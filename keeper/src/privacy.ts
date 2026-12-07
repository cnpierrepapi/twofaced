// PLAN tests 50-52 on devnet-tee, against the real devnet game (7 Dec: the Births 1h USDC table, 20), one short round:
//   50  can a non-member read the escrow (pot) balance?
//   51  does a bet's size leak through the player's balance change, or through place_bet's transaction
//       (instruction data, token balances in the tx meta, logs) when fetched by someone else?
//   52  can a wallet logged in AS THE PROGRAM'S OWN ADDRESS read the private pool or a bet?
// A = calls UP, really DOWN, $7.000000 ; B = calls UP, really UP, $13.000000 ; S = stranger, no bet, no SOL.
// Results go to keeper/privacy-results.txt. No key material is ever printed.
//
//   NETWORK=devnet npx tsx src/privacy.ts
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createMintToInstruction } from "@solana/spl-token";
import {
  DELEGATION_PROGRAM_ID,
  delegateBufferPdaFromDelegatedAccountAndOwnerProgram,
  delegateEphemeralAtaIx,
  delegationMetadataPdaFromDelegatedAccount,
  delegationRecordPdaFromDelegatedAccount,
  deriveEphemeralAta,
  deriveVault,
  deriveVaultAta,
  initEphemeralAtaIx,
  permissionPdaFromAccount,
  transferToVaultIx,
} from "@magicblock-labs/ephemeral-rollups-sdk";
import bs58 from "bs58";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  NETWORK, PROGRAM_ID, TEE_VALIDATOR, USD, SIDE_UP, SIDE_DOWN,
  base, er, send, ix, loadKey, keyIn, sleep, exists, ownerOf, readSlot, statusName, TxError,
  u8, i64, u64, configPda, slotPda, poolPda, poolPermission, betPda, profilePda, ata, slotEata,
} from "./chain.js";

if (NETWORK !== "devnet") throw new Error("privacy tests run on devnet only");
// table 40: test-only (outside the keeper's tables 0-39, so the keeper never touches its rounds); set 2 = test-USDC,
// market 0 = Births 1h, an OVER/UNDER round settled here on a made-up count (this script tests privacy, not data)
const SLOT_ID = 40;
const LINE = 1_800n;
const ZERO32 = Buffer.alloc(32);
const A_AMOUNT = 7n * USD;
const B_AMOUNT = 13n * USD;

const DEPLOYER_KEY = "\\\\wsl.localhost\\Ubuntu-24.04\\root\\.config\\solana\\id.json";
const PROGRAM_KEY = "C:\\Users\\user\\secrets\\twofaced\\twofaced-keypair.json";
const SECRETS = "C:\\Users\\user\\secrets\\twofaced\\devnet";
const TEST = path.join(SECRETS, "test-players");
const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const OUT = path.join(HERE, "..", "privacy-results.txt");
const pub = JSON.parse(fs.readFileSync(path.join(HERE, "..", "devnet.json"), "utf8"));
const mint = new PublicKey(pub.usdcMint);

const admin = loadKey(DEPLOYER_KEY);
const keeper = keyIn(SECRETS, "keeper");
const treasury = keyIn(SECRETS, "treasury");
const A = keyIn(TEST, "playerA");
const B = keyIn(TEST, "playerB");
const S = keyIn(TEST, "stranger");
const programKey = loadKey(PROGRAM_KEY);

const slot = slotPda(SLOT_ID);
const pool = poolPda(SLOT_ID);
const escrow = ata(slot, mint);
const results: Record<string, unknown> = {};
function record(k: string, v: unknown) {
  results[k] = v;
  console.log(`  [${k}] ${typeof v === "string" ? v : JSON.stringify(v)}`);
}

// ------------------------------------------------------------------ helpers

async function tokenAmount(conn: Connection, a: PublicKey): Promise<string> {
  try {
    const info = await conn.getAccountInfo(a, "confirmed");
    if (!info) return "no account returned";
    if (info.data.length < 72) return `data ${info.data.length} bytes`;
    return `${Number(info.data.readBigUInt64LE(64)) / 1e6} USDC`;
  } catch (e: any) {
    return `error: ${`${e?.message ?? e}`.slice(0, 120)}`;
  }
}
async function tokenBalanceRpc(conn: Connection, a: PublicKey): Promise<string> {
  try {
    const r = await conn.getTokenAccountBalance(a, "confirmed");
    return `${r.value.uiAmountString} USDC`;
  } catch (e: any) {
    return `error: ${`${e?.message ?? e}`.slice(0, 120)}`;
  }
}
const hash = (b: Buffer | undefined) => (b ? crypto.createHash("sha256").update(b).digest("hex").slice(0, 16) : "none");
async function baseData(a: PublicKey) {
  const info = await base.getAccountInfo(a, "confirmed");
  return info ? { lamports: info.lamports, len: info.data.length, hash: hash(info.data) } : null;
}
/** Does this buffer contain the amount as a little-endian u64? */
function containsAmount(buf: Buffer, amount: bigint): boolean {
  return buf.includes(u64(amount));
}

/** What a viewer gets for a transaction: ix data with the amount? token balances? logs with the amount? */
async function txLeak(conn: Connection, sig: string, amount: bigint): Promise<Record<string, unknown>> {
  try {
    const tx = await conn.getTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
    if (!tx) return { returned: false };
    const msg: any = tx.transaction.message;
    const ixs: any[] = msg.compiledInstructions ?? msg.instructions ?? [];
    const datas = ixs.map((i) => Buffer.from(typeof i.data === "string" ? bs58.decode(i.data) : i.data));
    const amountInIxData = datas.some((d) => containsAmount(d, amount));
    const pre = tx.meta?.preTokenBalances ?? [];
    const post = tx.meta?.postTokenBalances ?? [];
    const logs = tx.meta?.logMessages ?? [];
    const amountNum = Number(amount) / 1e6;
    return {
      returned: true,
      amountInIxData,
      tokenBalancesShown: pre.length + post.length,
      tokenBalances: [...pre, ...post].map((b: any) => b.uiTokenAmount?.uiAmountString),
      amountInLogs: logs.some((l) => l.includes(String(amount)) || l.includes(String(amountNum))),
    };
  } catch (e: any) {
    return { returned: false, error: `${e?.message ?? e}`.slice(0, 160) };
  }
}

// ------------------------------------------------------------------ players

async function fund() {
  const ixs: TransactionInstruction[] = [];
  for (const k of [A, B]) {
    const have = await base.getBalance(k.publicKey);
    const want = Math.round(0.05 * LAMPORTS_PER_SOL);
    if (have < want) ixs.push(SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: k.publicKey, lamports: want - have }));
  }
  if (ixs.length) await send(base, ixs, [admin], "fund test players A + B");
}

async function deposit(owner: Keypair, amount: bigint, name: string) {
  const [eata] = deriveEphemeralAta(owner.publicKey, mint);
  if ((await ownerOf(base, eata))?.equals(DELEGATION_PROGRAM_ID)) return;
  const [vault] = deriveVault(mint);
  const vaultAta = deriveVaultAta(mint, vault);
  const ownerAta = ata(owner.publicKey, mint);
  const ixs: TransactionInstruction[] = [
    createAssociatedTokenAccountIdempotentInstruction(owner.publicKey, ownerAta, owner.publicKey, mint),
    createMintToInstruction(mint, ownerAta, admin.publicKey, amount),
  ];
  if (!(await exists(base, eata))) ixs.push(initEphemeralAtaIx(eata, owner.publicKey, mint, owner.publicKey));
  ixs.push(transferToVaultIx(eata, vault, mint, ownerAta, vaultAta, owner.publicKey, amount));
  ixs.push(delegateEphemeralAtaIx(owner.publicKey, eata, TEE_VALIDATOR));
  await send(base, ixs, [owner, admin], `${name}: 50 test-USDC onto the rollup`);
}

async function profile(p: Keypair, name: string) {
  const prof = profilePda(p.publicKey);
  if (!(await exists(base, prof))) await send(base, [ix("create_profile", Buffer.alloc(0), { player: p.publicKey, profile: prof })], [p], `${name}: create_profile`);
  if (!(await ownerOf(base, prof))?.equals(DELEGATION_PROGRAM_ID)) {
    await send(base, [ix("delegate_profile", Buffer.alloc(0), {
      player: p.publicKey, profile: prof,
      buffer_profile: delegateBufferPdaFromDelegatedAccountAndOwnerProgram(prof, PROGRAM_ID),
      delegation_record_profile: delegationRecordPdaFromDelegatedAccount(prof),
      delegation_metadata_profile: delegationMetadataPdaFromDelegatedAccount(prof),
    })], [p], `${name}: delegate_profile`);
  }
}

async function bet(p: Keypair, call: number, real: number, amount: bigint, name: string): Promise<string> {
  const b = betPda(SLOT_ID, p.publicKey);
  return send(await er(p), [
    ix("place_bet", Buffer.concat([u8(call), u8(real), u64(amount)]), {
      player: p.publicKey, config: configPda, slot, pool, bet: b, player_tokens: ata(p.publicKey, mint), slot_tokens: escrow,
    }),
    ix("protect_bet", Buffer.alloc(0), { player: p.publicKey, slot, bet: b, bet_permission: permissionPdaFromAccount(b) }),
  ], [p], name);
}

async function keeperAt(name: string, args: Buffer, extra: Record<string, PublicKey>, notBefore: number, label: string) {
  while (Date.now() / 1000 < notBefore + 2) await sleep(1000);
  for (let i = 0; ; i++) {
    try {
      return await send(await er(keeper), [ix(name, args, { keeper: keeper.publicKey, config: configPda, slot, pool, ...extra })], [keeper], label);
    } catch (e) {
      if (i < 10 && e instanceof TxError && e.has("TooEarly|0x1784")) { await sleep(2000); continue; }
      throw e;
    }
  }
}

// ------------------------------------------------------------------ main

async function main() {
  console.log(`network ${NETWORK} program ${PROGRAM_ID.toBase58()} slot ${SLOT_ID} (test-USDC)`);
  record("programKeyMatchesProgramId", programKey.publicKey.equals(PROGRAM_ID));
  await fund();
  await deposit(A, 50n * USD, "A");
  await deposit(B, 50n * USD, "B");
  await profile(A, "A");
  await profile(B, "B");

  let st = await readSlot(await er(keeper), SLOT_ID);
  // a round left open by an earlier run that stopped (no bets, past its lock window): settle it as void, close it
  if (st && statusName(st.status) === "open" && st.player_count === 0 && Date.now() / 1000 > Number(st.lock_ts.toString()) + 61) {
    const kc = await er(keeper);
    await send(kc, [ix("settle_round", Buffer.concat([i64(0n), i64(0n), Buffer.alloc(4), ZERO32]), {
      keeper: keeper.publicKey, config: configPda, slot, pool, pool_permission: poolPermission(SLOT_ID),
    })], [keeper], "leftover empty round: settle as void");
    await send(kc, [ix("close_round", Buffer.alloc(0), {
      keeper: keeper.publicKey, config: configPda, slot, pool, slot_tokens: ata(slot, mint), treasury_tokens: ata(treasury.publicKey, mint),
    })], [keeper], "leftover empty round: close");
    st = await readSlot(kc, SLOT_ID);
  }
  if (!st || statusName(st.status) !== "free") throw new Error(`slot ${SLOT_ID} is not free (${st ? statusName(st.status) : "missing"}): look before going on`);

  const sConn = await er(S);
  const bConn = await er(B);
  const kConn = await er(keeper);
  // test 52, part 1: will the TEE even log the program's own address in?
  let pConn: Connection | null = null;
  try {
    pConn = await er(programKey);
    record("t52.program.login", "token issued");
  } catch (e: any) {
    record("t52.program.login", `refused: ${`${e?.message ?? e}`.slice(0, 120)}`);
  }
  // and what does a request with NO login at all get?
  const anon = new Connection(`${(await import("./chain.js")).TEE_URL}`, "confirmed");

  // escrow + balances before any bet
  const baseEataBefore = await baseData(slotEata(SLOT_ID, mint));
  const baseVaultAtaBefore = await baseData(deriveVaultAta(mint, deriveVault(mint)[0]));
  const aBalBefore = { strangerRaw: await tokenAmount(sConn, ata(A.publicKey, mint)), strangerRpc: await tokenBalanceRpc(sConn, ata(A.publicKey, mint)) };

  const now = BigInt(Math.floor(Date.now() / 1000));
  const lockTs = now + 100n;
  const closeTs = lockTs + 60n;
  await send(kConn, [ix("open_round", Buffer.concat([i64(lockTs), i64(closeTs), i64(LINE), ZERO32]), {
    keeper: keeper.publicKey, config: configPda, slot, pool, pool_permission: poolPermission(SLOT_ID),
  })], [keeper], "open_round (lock in 100 s, close 60 s later)");

  const sigA = await bet(A, SIDE_UP, SIDE_DOWN, A_AMOUNT, "A: calls UP, really DOWN, $7 (place_bet + protect_bet)");
  const sigB = await bet(B, SIDE_UP, SIDE_UP, B_AMOUNT, "B: calls UP, really UP, $13 (place_bet + protect_bet)");
  await sleep(3000);

  console.log("\n--- test 50: escrow (the pot, $20 now)");
  record("t50.escrow.strangerRaw", await tokenAmount(sConn, escrow));
  record("t50.escrow.strangerRpc", await tokenBalanceRpc(sConn, escrow));
  record("t50.escrow.playerBRaw", await tokenAmount(bConn, escrow));
  record("t50.escrow.keeperRaw", await tokenAmount(kConn, escrow));
  record("t50.escrow.keeperRpc", await tokenBalanceRpc(kConn, escrow));
  const baseEataAfter = await baseData(slotEata(SLOT_ID, mint));
  record("t50.base.slotEataChanged", JSON.stringify(baseEataBefore) !== JSON.stringify(baseEataAfter));
  const baseVaultAtaAfter = await baseData(deriveVaultAta(mint, deriveVault(mint)[0]));
  record("t50.base.mintVaultChanged", JSON.stringify(baseVaultAtaBefore) !== JSON.stringify(baseVaultAtaAfter));

  console.log("\n--- test 51: does A's $7 leak?");
  record("t51.aBalance.before", aBalBefore);
  record("t51.aBalance.after", { strangerRaw: await tokenAmount(sConn, ata(A.publicKey, mint)), strangerRpc: await tokenBalanceRpc(sConn, ata(A.publicKey, mint)) });
  record("t51.aBalance.ownView", await tokenAmount(await er(A), ata(A.publicKey, mint)));
  record("t51.txA.byStranger", await txLeak(sConn, sigA, A_AMOUNT));
  record("t51.txA.byPlayerB", await txLeak(bConn, sigA, A_AMOUNT));
  record("t51.txA.byKeeper", await txLeak(kConn, sigA, A_AMOUNT));
  record("t51.txA.byA (control)", await txLeak(await er(A), sigA, A_AMOUNT));
  try {
    const sigs = await sConn.getSignaturesForAddress(slot, { limit: 20 }, "confirmed");
    record("t51.stranger.signaturesForSlot", { count: sigs.length, includesA: sigs.some((s) => s.signature === sigA) });
  } catch (e: any) {
    record("t51.stranger.signaturesForSlot", `error: ${`${e?.message ?? e}`.slice(0, 120)}`);
  }

  console.log("\n--- test 52: logged in as the program's own address");
  const betA = betPda(SLOT_ID, A.publicKey);
  if (pConn) {
    record("t52.program.readsPool", await exists(pConn, pool));
    record("t52.program.readsBetA", await exists(pConn, betA));
  }
  const anonRead = async (a: PublicKey) => {
    try { return await exists(anon, a); } catch (e: any) { return `error: ${`${e?.message ?? e}`.slice(0, 100)}`; }
  };
  record("t52.noLogin.readsSlot", await anonRead(slot));
  record("t52.noLogin.readsPool", await anonRead(pool));
  record("t52.noLogin.readsBetA", await anonRead(betA));
  record("t52.noLogin.escrow", await tokenAmount(anon, escrow));
  console.log("\n--- controls");
  record("ctl.A.readsOwnBet", await exists(await er(A), betA));
  record("ctl.B.readsBetA", await exists(bConn, betA));
  record("ctl.stranger.readsBetA", await exists(sConn, betA));
  record("ctl.keeper.readsPool", await exists(kConn, pool));
  record("ctl.stranger.readsPool", await exists(sConn, pool));
  const open = await readSlot(sConn, SLOT_ID);
  record("ctl.stranger.seesBarBeforePublish", { up: Number(open.visible_up) / 1e6, down: Number(open.visible_down) / 1e6, players: open.player_count });

  console.log("\n--- finishing the round");
  await keeperAt("publish_split", Buffer.alloc(0), {}, 0, "publish_split");
  const pub1 = await readSlot(sConn, SLOT_ID);
  record("ctl.stranger.seesBarAfterPublish", { up: Number(pub1.visible_up) / 1e6, down: Number(pub1.visible_down) / 1e6 });
  await keeperAt("lock_round", Buffer.concat([i64(0n), i64(0n), PublicKey.default.toBuffer(), ZERO32]), {}, Number(lockTs), "lock_round");
  // OVER wins (count 1,801 > line 1,800); no CoinGecko read here: this script tests privacy, not the data
  await keeperAt("settle_round", Buffer.concat([i64(LINE + 1n), i64(0n), Buffer.alloc(4), ZERO32]), { pool_permission: poolPermission(SLOT_ID) }, Number(closeTs), "settle_round (the reveal)");
  record("ctl.stranger.readsPoolAfterSettle", await exists(sConn, pool));
  const done = await readSlot(sConn, SLOT_ID);
  record("round", { status: statusName(done.status), result: done.result, line: Number(done.line), count: Number(done.close_a), fee: Number(done.fee) / 1e6 });
  const players = [A, B];
  for (let i = 0; i < done.player_count; i++) {
    const p = done.roster[i].player as PublicKey;
    const b = betPda(SLOT_ID, p);
    await send(kConn, [ix("pay_out", u8(i), {
      crank: keeper.publicKey, config: configPda, slot, pool, player: p, bet: b,
      bet_permission: permissionPdaFromAccount(b), player_tokens: ata(p, mint), slot_tokens: escrow, profile: profilePda(p),
    })], [keeper], `pay_out ${i}`);
  }
  await send(kConn, [ix("close_round", Buffer.alloc(0), {
    keeper: keeper.publicKey, config: configPda, slot, pool, slot_tokens: escrow, treasury_tokens: ata(treasury.publicKey, mint),
  })], [keeper], "close_round");
  record("after.balances.ownView", { A: await tokenAmount(await er(A), ata(A.publicKey, mint)), B: await tokenAmount(bConn, ata(B.publicKey, mint)) });
  record("after.slotStatus", statusName((await readSlot(kConn, SLOT_ID)).status));
  void players;

  fs.appendFileSync(OUT, `--- privacy run ${new Date().toISOString()} network=${NETWORK} slot=${SLOT_ID}\n${JSON.stringify(results, null, 2)}\n`);
  console.log(`\nwrote ${path.basename(OUT)}`);
}

main().catch((e) => {
  fs.appendFileSync(OUT, `--- privacy run FAILED ${new Date().toISOString()}: ${e?.message ?? e}\n${JSON.stringify(results, null, 2)}\n`);
  console.error("PRIVACY RUN STOPPED:", e?.message ?? e);
  process.exit(1);
});
