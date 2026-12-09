// One-time (re-runnable) set-up of the crowd bank (his ask 9 Dec): the bank's game account on the rollup, with everything
// but KEEP + set-up headroom wrapped into game money. The bank never plays (no player record). Once the program's fee
// address points at the bank, every round's 3% lands here and the crowd service tops members up from it.
// Key: C:\Users\user\secrets\twofaced\<network>\bots\bank.json (never printed). Runs locally, never on Railway.
//
//   NETWORK=mainnet BASE_RPC_URL=... npx tsx src/crowd/bank-setup.ts
import { PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createSyncNativeInstruction } from "@solana/spl-token";
import { DELEGATION_PROGRAM_ID, delegateEphemeralAtaIx, deriveEphemeralAta, deriveVault, deriveVaultAta, initEphemeralAtaIx, transferToVaultIx } from "@magicblock-labs/ephemeral-rollups-sdk";
import { NATIVE_MINT, NETWORK, TEE_VALIDATOR, ata, base, er, exists, loadKey, ownerOf, send } from "../chain.js";

const SOL = new PublicKey(NATIVE_MINT);
/** Left in the bank's wallet: above Solana's 890,880 minimum, enough for a few fees. */
const KEEP = 1_000_000n;
/** The same set-up for the treasury cost 5,945,001 on mainnet (7 Dec); what isn't used stays in the wallet. */
const SETUP_HEADROOM = 6_500_000n;

async function main() {
  const w = loadKey(`C:/Users/user/secrets/twofaced/${NETWORK}/bots/bank.json`);
  const name = `bank (${w.publicKey.toBase58().slice(0, 6)})`;
  const b0 = BigInt(await base.getBalance(w.publicKey, "confirmed"));
  const [eata] = deriveEphemeralAta(w.publicKey, SOL);
  if ((await ownerOf(base, eata))?.equals(DELEGATION_PROGRAM_ID)) { console.log(`${name}: game account already on the rollup`); }
  else {
    const wrapped = b0 - KEEP - SETUP_HEADROOM;
    if (wrapped <= 0n) throw new Error(`${name}: too little to wrap (${b0})`);
    const [vault] = deriveVault(SOL);
    const wAta = ata(w.publicKey, SOL);
    const ixs: TransactionInstruction[] = [
      createAssociatedTokenAccountIdempotentInstruction(w.publicKey, wAta, w.publicKey, SOL),
      SystemProgram.transfer({ fromPubkey: w.publicKey, toPubkey: wAta, lamports: wrapped }),
      createSyncNativeInstruction(wAta),
    ];
    if (!(await exists(base, eata))) ixs.push(initEphemeralAtaIx(eata, w.publicKey, SOL, w.publicKey));
    ixs.push(transferToVaultIx(eata, vault, SOL, wAta, deriveVaultAta(SOL, vault), w.publicKey, wrapped));
    ixs.push(delegateEphemeralAtaIx(w.publicKey, eata, TEE_VALIDATOR));
    await send(base, ixs, [w], `${name}: game money to the rollup`);
    const b1 = BigInt(await base.getBalance(w.publicKey, "confirmed"));
    console.log(`${name}: wallet ${b0} -> ${b1}; wrapped ${wrapped}; set-up cost ${b0 - b1 - wrapped} lamports`);
  }
  for (let i = 0; i < 10; i++) {
    await new Promise((r) => setTimeout(r, 3000));
    try {
      const info = await (await er(w)).getAccountInfo(ata(w.publicKey, SOL), "confirmed");
      if (info) { console.log(`${name}: game money on the rollup ${info.data.readBigUInt64LE(64)} (owner ${info.owner.toBase58().slice(0, 8)})`); return; }
    } catch (e: any) { console.log(`${name}: rollup read failed: ${`${e?.message ?? e}`.slice(0, 120)}`); }
  }
  console.log(`${name}: not visible on the rollup yet`);
}

main().catch((e) => { console.error("BANK SET-UP STOPPED:", e?.message ?? e); process.exit(1); });
