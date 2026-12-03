pub mod constants;
pub mod error;
pub mod instructions;
pub mod settlement;
pub mod state;

use anchor_lang::prelude::*;

pub use constants::*;
pub use instructions::*;
pub use state::*;

declare_id!("DNNjsLz5XDm2F25LMDUi3VjFtY9u3VGLWYADk41nnnpt");

#[program]
pub mod twofaced {
    use super::*;

    pub fn initialize(ctx: Context<Initialize>) -> Result<()> {
        initialize::handler(ctx)
    }
}
