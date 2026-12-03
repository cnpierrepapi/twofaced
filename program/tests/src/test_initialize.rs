use anchor_client::{
    CommitmentConfig,
    Client, Cluster,
};
use solana_keypair::{read_keypair_file};
use solana_pubkey::Pubkey;

#[test]
fn test_initialize() {
    let program_id = "DNNjsLz5XDm2F25LMDUi3VjFtY9u3VGLWYADk41nnnpt";
    let anchor_wallet = std::env::var("ANCHOR_WALLET").unwrap();
    let payer = read_keypair_file(&anchor_wallet).unwrap();

    let client = Client::new_with_options(Cluster::Localnet, &payer, CommitmentConfig::confirmed());
    let program_id = Pubkey::try_from(program_id).unwrap();
    let program = client.program(program_id).unwrap();

    let tx = program
        .request()
        .accounts(twofaced::accounts::Initialize {})
        .args(twofaced::instruction::Initialize {})
        .send()
        .expect("");

    println!("Your transaction signature {}", tx);
}
