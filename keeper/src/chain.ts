// Shared chain helpers for TWO FACED scripts and the keeper: network endpoints, TEE login, sending with
// retries, instructions built from the IDL, and every program address. No key material is ever printed.
import {
  ComputeBudgetProgram,
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import {
  DELEGATION_PROGRAM_ID,
  EPHEMERAL_SPL_TOKEN_PROGRAM_ID,
  EPHEMERAL_VAULT_ID,
  MAGIC_CONTEXT_ID,
  MAGIC_PROGRAM_ID,
  PERMISSION_PROGRAM_ID,
  deriveEphemeralAta,
  getAuthToken,
  permissionPdaFromAccount,
} from "@magicblock-labs/ephemeral-rollups-sdk";
import { BorshAccountsCoder } from "@anchor-lang/core";
import nacl from "tweetnacl";
import fs from "node:fs";
import path from "node:path";

// ------------------------------------------------------------------ network

export type Network = "devnet" | "mainnet";
export const NETWORK: Network = (process.env.NETWORK as Network) ?? "devnet";
if (NETWORK !== "devnet" && NETWORK !== "mainnet") throw new Error(`NETWORK must be devnet or mainnet, got ${NETWORK}`);

const ENDPOINTS: Record<Network, { base: string; tee: string }> = {
  devnet: { base: "https://api.devnet.solana.com", tee: "https://devnet-tee.magicblock.app" },
  mainnet: { base: "https://api.mainnet-beta.solana.com", tee: "https://mainnet-tee.magicblock.app" },
};
export const BASE_URL = process.env.BASE_RPC_URL || ENDPOINTS[NETWORK].base;
export const TEE_URL = process.env.TEE_URL || ENDPOINTS[NETWORK].tee;
export const TEE_VALIDATOR = new PublicKey("MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo");

// ------------------------------------------------------------------ program + markets

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
export const IDL = JSON.parse(fs.readFileSync(process.env.IDL_PATH || path.join(HERE, "..", "idl", "twofaced.json"), "utf8"));
export const PROGRAM_ID = new PublicKey(IDL.address);

import { SLOT_IDS as ALL_SLOTS, marketOfSlot as marketIndexOfSlot } from "./keeper/lanes.js";
import { CG_MARKETS } from "./cg/markets.js";
export { LANES, NATIVE_MINT, currencyOf, laneName, laneOf, setOf, units } from "./keeper/lanes.js";

export const SLOTS_PER_MARKET = 4;
/** The five CoinGecko markets (7 Dec, PLAN 14; cg/markets.ts). No price feeds any more. */
export const MARKETS = CG_MARKETS.map((m) => ({ id: m.id, name: m.name, key: m.key }));
/** 40 tables: 0-19 SOL tables, 20-39 USDC tables (test-USDC on devnet); see keeper/lanes.ts. */
export const SLOT_IDS = ALL_SLOTS;
export const marketOfSlot = (slotId: number) => MARKETS[marketIndexOfSlot(slotId)];

export const USD = 1_000_000n;
export const SIDE_UP = 1; // state.rs: SIDE_UP = 1, SIDE_DOWN = 2
export const SIDE_DOWN = 2;

// ------------------------------------------------------------------ keys (never printed)

export function loadKey(file: string): Keypair {
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(file, "utf8"))));
}
/** Loads `<dir>/<name>.json`, creating a fresh key there first if it doesn't exist. */
export function keyIn(dir: string, name: string): Keypair {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${name}.json`);
  if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(Array.from(Keypair.generate().secretKey)));
  return loadKey(file);
}
/** A key from an env var holding the JSON byte array (Railway), else from a file. */
export function keyFromEnvOr(envName: string, file: string): Keypair {
  const raw = process.env[envName];
  if (raw) return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw)));
  return loadKey(file);
}

// ------------------------------------------------------------------ connections

export const base = new Connection(BASE_URL, "confirmed");
const erConns = new Map<string, { conn: Connection; at: number }>();
/** A connection to the private rollup logged in as `who`. Re-logs in after `maxAgeMs` or when told to. */
export async function er(who: Keypair, opts: { fresh?: boolean; maxAgeMs?: number } = {}): Promise<Connection> {
  const k = who.publicKey.toBase58();
  const cached = erConns.get(k);
  const maxAge = opts.maxAgeMs ?? 30 * 60_000;
  if (!cached || opts.fresh || Date.now() - cached.at > maxAge) {
    const { token } = await getAuthToken(TEE_URL, who.publicKey, (m: Uint8Array) =>
      Promise.resolve(nacl.sign.detached(m, who.secretKey)),
    );
    erConns.set(k, { conn: new Connection(`${TEE_URL}?token=${token}`, "confirmed"), at: Date.now() });
  }
  return erConns.get(k)!.conn;
}

// ------------------------------------------------------------------ sending

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class TxError extends Error {
  constructor(message: string, public logs: string[], public label: string) {
    super(message);
  }
  /** True if the logs or message carry this Anchor error name or hex code. */
  has(nameOrCode: string): boolean {
    return new RegExp(nameOrCode, "i").test(`${this.message}\n${this.logs.join("\n")}`);
  }
}

/** Sends and waits for "confirmed". Retries network trouble (3 tries); program errors throw TxError at once. */
export async function send(
  conn: Connection,
  ixs: TransactionInstruction[],
  signers: Keypair[],
  label: string,
  opts: { quiet?: boolean; onRetry?: (message: string) => void } = {},
): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    let tx: Transaction | undefined;
    try {
      const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
      tx = new Transaction({ feePayer: signers[0].publicKey, blockhash, lastValidBlockHeight }).add(...ixs);
      tx.sign(...signers);
      const sig = await conn.sendRawTransaction(tx.serialize(), { skipPreflight: false });
      for (let i = 0; i < 60; i++) {
        const st = (await conn.getSignatureStatuses([sig])).value[0];
        if (st?.err) throw new Error(`${label} failed on chain: ${JSON.stringify(st.err)}`);
        if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) {
          if (!opts.quiet) console.log(`  ok  ${label}  ${sig}`);
          return sig;
        }
        await sleep(1000);
      }
      throw new Error(`${label}: not confirmed in 60 s`);
    } catch (e: any) {
      let logs: string[] = e?.logs ?? e?.transactionLogs ?? [];
      if (!logs.length && typeof e?.getLogs === "function") {
        try { logs = (await e.getLogs(conn)) ?? []; } catch { /* no logs */ }
      }
      if (!logs.length && tx) {
        try {
          const sim = await conn.simulateTransaction(tx);
          logs = [`simulate err: ${JSON.stringify(sim.value.err)}`, ...(sim.value.logs ?? [])];
        } catch (s: any) { logs = [`simulate failed: ${s?.message ?? s}`]; }
      }
      const msg = `${e?.message ?? e}`.split("\n")[0];
      const programError = /custom program error|failed on chain|Simulation failed/i.test(msg);
      if (attempt >= 3 || programError) {
        if (!opts.quiet) {
          console.log(`  FAIL ${label}: ${msg}`);
          for (const l of logs.slice(-30)) console.log(`       ${l}`);
        }
        throw new TxError(msg, logs, label);
      }
      opts.onRetry?.(msg);
      if (!opts.quiet) console.log(`  retry ${label} (${msg})`);
      await sleep(2000);
    }
  }
}

export const computeLimit = (units: number) => ComputeBudgetProgram.setComputeUnitLimit({ units });
/** init_slot uses ~150-207k compute units depending on the mint: always send it with 400k. */
export const INIT_SLOT_COMPUTE_UNITS = 400_000;
/** retire_slot hands the escrow back on the live rollup: needs the 1.4M maximum. */
export const RETIRE_SLOT_COMPUTE_UNITS = 1_400_000;

// ------------------------------------------------------------------ instructions from the IDL

type Flat = { name: string; signer: boolean; writable: boolean; optional: boolean };
function flatten(accounts: any[]): Flat[] {
  const out: Flat[] = [];
  for (const a of accounts) {
    if (a.accounts) out.push(...flatten(a.accounts));
    else out.push({ name: a.name, signer: !!a.signer, writable: !!a.writable, optional: !!a.optional });
  }
  return out;
}
const FIXED: Record<string, PublicKey> = {
  system_program: SystemProgram.programId,
  token_program: TOKEN_PROGRAM_ID,
  associated_token_program: ASSOCIATED_TOKEN_PROGRAM_ID,
  permission_program: PERMISSION_PROGRAM_ID,
  ephemeral_vault: EPHEMERAL_VAULT_ID,
  vault: EPHEMERAL_VAULT_ID,
  magic_program: MAGIC_PROGRAM_ID,
  magic_context: MAGIC_CONTEXT_ID,
  delegation_program: DELEGATION_PROGRAM_ID,
  ephemeral_token_program: EPHEMERAL_SPL_TOKEN_PROGRAM_ID,
  owner_program: PROGRAM_ID,
  validator: TEE_VALIDATOR,
};
export function ix(name: string, args: Buffer, accounts: Record<string, PublicKey>): TransactionInstruction {
  const def = IDL.instructions.find((i: any) => i.name === name);
  if (!def) throw new Error(`no instruction ${name} in IDL`);
  const keys = flatten(def.accounts).map((a) => {
    const pubkey = accounts[a.name] ?? FIXED[a.name];
    if (!pubkey) throw new Error(`${name}: no account for ${a.name}`);
    return { pubkey, isSigner: a.signer, isWritable: a.writable };
  });
  return new TransactionInstruction({ programId: PROGRAM_ID, keys, data: Buffer.concat([Buffer.from(def.discriminator), args]) });
}
export const u8 = (v: number) => Buffer.from([v]);
export const u16 = (v: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(v); return b; };
export const u64 = (v: bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(v); return b; };
export const i64 = (v: bigint) => { const b = Buffer.alloc(8); b.writeBigInt64LE(v); return b; };
export const bool = (v: boolean) => Buffer.from([v ? 1 : 0]);

// ------------------------------------------------------------------ addresses

const pda = (seeds: Buffer[]) => PublicKey.findProgramAddressSync(seeds, PROGRAM_ID)[0];
export const configPda = pda([Buffer.from("config")]);
/** Seed "table" since 6 Dec (the CoinGecko tables live at fresh addresses; program constants.rs SLOT_SEED). */
export const slotPda = (slotId: number) => pda([Buffer.from("table"), u16(slotId)]);
export const poolPda = (slotId: number) => pda([Buffer.from("pool"), slotPda(slotId).toBuffer()]);
export const poolPermission = (slotId: number) => permissionPdaFromAccount(poolPda(slotId));
export const betPda = (slotId: number, player: PublicKey) => pda([Buffer.from("bet"), slotPda(slotId).toBuffer(), player.toBuffer()]);
/** Seed "player" since 5 Dec (profiles gained a SOL P&L field; the old "profile" accounts are orphaned on devnet). */
export const profilePda = (player: PublicKey) => pda([Buffer.from("player"), player.toBuffer()]);
export const ata = (owner: PublicKey, mint: PublicKey) => getAssociatedTokenAddressSync(mint, owner, true);
export const slotEata = (slotId: number, mint: PublicKey) => deriveEphemeralAta(slotPda(slotId), mint)[0];

// ------------------------------------------------------------------ reading accounts

export const coder = new BorshAccountsCoder(IDL);
export async function exists(conn: Connection, a: PublicKey): Promise<boolean> {
  const info = await conn.getAccountInfo(a, "confirmed");
  return !!info && (info.lamports > 0 || info.data.length > 0);
}
export async function ownerOf(conn: Connection, a: PublicKey): Promise<PublicKey | null> {
  const info = await conn.getAccountInfo(a, "confirmed");
  return info && info.lamports > 0 ? info.owner : null;
}
export const statusName = (s: any) => Object.keys(s)[0].toLowerCase();
export async function readConfig(conn: Connection): Promise<any | null> {
  const info = await conn.getAccountInfo(configPda, "confirmed");
  return info ? coder.decode("Config", info.data) : null;
}
export async function readSlot(conn: Connection, slotId: number): Promise<any | null> {
  const info = await conn.getAccountInfo(slotPda(slotId), "confirmed");
  return info && info.data.length ? coder.decode("RoundSlot", info.data) : null;
}
