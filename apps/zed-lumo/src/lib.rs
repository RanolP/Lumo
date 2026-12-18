//! Runs lumo-lsp for `.lumo` files. Highlighting comes from the server's semantic tokens, since this extension has no
//! tree-sitter grammar yet.

use zed_extension_api::{self as zed, settings::LspSettings};

/// The server's entry point inside a checkout of the Lumo repository.
const CHECKOUT_MAIN: &str = "apps/lumo-lsp/src/main.ts";

struct Lumo;

impl Lumo {
    /// The command from `lsp.lumo-lsp.binary` in the settings, when it names a path.
    fn configured(worktree: &zed::Worktree) -> Option<zed::Command> {
        let binary = LspSettings::for_worktree("lumo-lsp", worktree).ok()?.binary?;
        Some(zed::Command {
            command: binary.path?,
            args: binary.arguments.unwrap_or_default(),
            env: binary.env.map(|env| env.into_iter().collect()).unwrap_or_default(),
        })
    }

    /// The server of the open Lumo checkout, run with the `node` on `PATH`, which strips TypeScript types itself.
    fn checkout(worktree: &zed::Worktree) -> Option<zed::Command> {
        worktree.read_text_file("apps/lumo-lsp/package.json").ok()?;
        let node = worktree.which("node")?;
        Some(zed::Command {
            command: node,
            args: vec![format!("{}/{CHECKOUT_MAIN}", worktree.root_path())],
            env: worktree.shell_env(),
        })
    }

    /// A `lumo-lsp` on `PATH`, such as `apps/lumo-lsp/bin/lumo-lsp` linked by `npm link`.
    fn on_path(worktree: &zed::Worktree) -> Option<zed::Command> {
        Some(zed::Command { command: worktree.which("lumo-lsp")?, args: vec![], env: worktree.shell_env() })
    }
}

impl zed::Extension for Lumo {
    fn new() -> Self {
        Self
    }

    fn language_server_command(
        &mut self,
        _language_server_id: &zed::LanguageServerId,
        worktree: &zed::Worktree,
    ) -> zed::Result<zed::Command> {
        Self::configured(worktree)
            .or_else(|| Self::checkout(worktree))
            .or_else(|| Self::on_path(worktree))
            .ok_or_else(|| {
                "lumo-lsp was not found: set lsp.lumo-lsp.binary.path, open the Lumo repository, or put lumo-lsp on PATH"
                    .to_string()
            })
    }
}

zed::register_extension!(Lumo);
