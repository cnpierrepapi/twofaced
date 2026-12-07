// One-time (re-runnable) setup of the crowd's five members (PLAN 15). Runs locally, never on Railway. For each member
// with its SOL in: player record created and handed to the rollup, then everything but KEEP wrapped into game money on
// the rollup. Prints what the set-up itself cost on this network (the mainnet number for the app's first add).
// Keys: C:\Users\user\secrets\twofaced\<network>\bots\bot1..10.json (never printed).
//
//   NETWORK=mainnet BASE_RPC_URL=... npx tsx src/crowd/setup.ts            (all five)
//   NETWORK=mainnet BASE_RPC_URL=... CROWD_ONLY=1 npx tsx src/crowd/setup.ts (member 1 only)
import { PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createSyncNativeInstruction } from "@solana/spl-token";
import {
  DELEGATION_PROGRAM_ID, delegateBufferPdaFromDelegatedAccountAndOwnerProgram, delegateEphemeralAtaIx,
  delegationMetadataPdaFromDelegatedAccount, delegationRecordPdaFromDelegatedAccount, deriveEphemeralAta, deriveVault,
  deriveVaultAta, initEphemeralAtaIx, transferToVaultIx,
} from "@magicblock-labs/ephemeral-rollups-sdk";
import { NATIVE_MINT, NETWORK, PROGRAM_ID, TEE_VALIDATOR, ata, base, er, exists, ix, loadKey, ownerOf, profilePda, send } from "../chain.js";

const SOL = new PublicKey(NATIVE_MINT);
/** Left in each member's wallet after set-up, for fees (rollup bets are free; Solana fees are 5,000 a signature). */
const KEEP = 10_000_000n;
/** Headroom for the game account's own set-up (token accounts, rollup hand-over) taken out before wrapping. */
const SETUP_HEADROOM = 8_000_000n;
const MIN_FUNDED = 50_000_000n;

const only = process.env.CROWD_ONLY ? [Number(process.env.CROWD_ONLY)] : Array.from({ length: 10 }, (_, i) => i + 1);
const bal = async (k: PublicKey) => BigInt(await base.getBalance(k, "confirmed"));

async function main() {
  console.log(`crowd set-up on ${NETWORK}, members ${only.join(", ")}`);
  for (const i of only) {
    const w = loadKey(`C:/Users/user/secrets/twofaced/${NETWORK}/bots/bot${i}.json`);
    const name = `member ${i} (${w.publicKey.toBase58().slice(0, 6)})`;
    const b0 = await bal(w.publicKey);
    if (b0 < MIN_FUNDED) { console.log(`${name}: ${b0} lamports, not funded yet; skipped`); continue; }

    const prof = profilePda(w.publicKey);
    if (!(await exists(base, prof))) await send(base, [ix("create_profile", Buffer.alloc(0), { player: w.publicKey, profile: prof })], [w], `${name}: player record`);
    if (!(await ownerOf(base, prof))?.equals(DELEGATION_PROGRAM_ID)) {
      await send(base, [ix("delegate_profile", Buffer.alloc(0), {
        player: w.publicKey, profile: prof,
        buffer_profile: delegateBufferPdaFromDelegatedAccountAndOwnerProgram(prof, PROGRAM_ID),
        delegation_record_profile: delegationRecordPdaFromDelegatedAccount(prof),
        delegation_metadata_profile: delegationMetadataPdaFromDelegatedAccount(prof),
      })], [w], `${name}: player record to the rollup`);
    }

    const [eata] = deriveEphemeralAta(w.publicKey, SOL);
    let wrapped = 0n;
    if (!(await ownerOf(base, eata))?.equals(DELEGATION_PROGRAM_ID)) {
      const b1 = await bal(w.publicKey);
      wrapped = b1 - KEEP - SETUP_HEADROOM;
      if (wrapped <= 0n) throw new Error(`${name}: too little left to wrap (${b1})`);
      const [vault] = deriveVault(SOL);
      const vaultAta = deriveVaultAta(SOL, vault);
      const wAta = ata(w.publicKey, SOL);
      const ixs: TransactionInstruction[] = [
        createAssociatedTokenAccountIdempotentInstruction(w.publicKey, wAta, w.publicKey, SOL),
        SystemProgram.transfer({ fromPubkey: w.publicKey, toPubkey: wAta, lamports: wrapped }),
        createSyncNativeInstruction(wAta),
      ];
      if (!(await exists(base, eata))) ixs.push(initEphemeralAtaIx(eata, w.publicKey, SOL, w.publicKey));
      ixs.push(transferToVaultIx(eata, vault, SOL, wAta, vaultAta, w.publicKey, wrapped));
      ixs.push(delegateEphemeralAtaIx(w.publicKey, eata, TEE_VALIDATOR));
      await send(base, ixs, [w], `${name}: game money to the rollup`);
    }
    const b2 = await bal(w.publicKey);
    console.log(`${name}: wallet ${b0} -> ${b2}; wrapped ${wrapped}; set-up cost ${b0 - b2 - wrapped} lamports`);
  }
  await new Promise((r) => setTimeout(r, 4000));
  for (const i of only) {
    const w = loadKey(`C:/Users/user/secrets/twofaced/${NETWORK}/bots/bot${i}.json`);
    try {
      const info = await (await er(w)).getAccountInfo(ata(w.publicKey, SOL), "confirmed");
      console.log(`member ${i}: game money on the rollup ${info ? info.data.readBigUInt64LE(64) : "not visible yet"}`);
    } catch (e: any) {
      console.log(`member ${i}: rollup read failed: ${`${e?.message ?? e}`.slice(0, 120)}`);
    }
  }
}

main().catch((e) => { console.error("CROWD SET-UP STOPPED:", e?.message ?? e); process.exit(1); });
