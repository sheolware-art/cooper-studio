use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::ipc::Channel;

use crate::fetch::{command, download, exe, find_dir_with, guarded, make_runnable, remote_size, send, sha256_of, unpack};

static INSTALLING: AtomicBool = AtomicBool::new(false);
static CANCEL: AtomicBool = AtomicBool::new(false);

enum Kind {
    Github { repo: &'static str, asset: fn(&str) -> bool, test: &'static str, bin: &'static str },
    Npm { package: &'static str, bin: &'static str, extra: &'static [(&'static str, &'static str)] },
    Go { module: &'static str, package: &'static str },
    Dotnet { tool: &'static str },
    Gem { gem: &'static str, bin: &'static str },
    Jdtls,
    Kotlin,
    Maven { group: &'static str, artifact: &'static str },
    Wheel { package: &'static str, bin: &'static str },
    Ktlint,
    Dart,
    Hashicorp { product: &'static str },
    Flutter,
    Pses,
    OpenVsx { namespace: &'static str, name: &'static str, script: &'static str },
}

struct Spec {
    id: &'static str,
    cmd: &'static str,
    group: &'static str,
    windows_only: bool,
    kind: Kind,
}

fn linux_arch() -> &'static str {
    if cfg!(target_arch = "aarch64") { "aarch64" } else { "x86_64" }
}

fn rust_asset(name: &str) -> bool {
    if cfg!(windows) {
        name == "rust-analyzer-x86_64-pc-windows-msvc.zip"
    } else {
        name == format!("rust-analyzer-{}-unknown-linux-gnu.gz", linux_arch())
    }
}

fn clangd_asset(name: &str) -> bool {
    if cfg!(windows) {
        name.starts_with("clangd-windows-") && name.ends_with(".zip")
    } else {
        cfg!(target_arch = "x86_64") && name.starts_with("clangd-linux-") && name.ends_with(".zip")
    }
}

fn lua_asset(name: &str) -> bool {
    if cfg!(windows) {
        name.ends_with("-win32-x64.zip")
    } else if cfg!(target_arch = "aarch64") {
        name.ends_with("-linux-arm64.tar.gz")
    } else {
        name.ends_with("-linux-x64.tar.gz")
    }
}

const SPECS: &[Spec] = &[
    Spec { group: "lsp", windows_only: false, id: "rust-analyzer", cmd: "rust-analyzer", kind: Kind::Github { repo: "rust-lang/rust-analyzer", asset: rust_asset, test: if cfg!(windows) { "rust-analyzer-test.zip" } else { "rust-analyzer-test.gz" }, bin: "rust-analyzer" } },
    Spec { group: "lsp", windows_only: false, id: "clangd", cmd: "clangd", kind: Kind::Github { repo: "clangd/clangd", asset: clangd_asset, test: "clangd-test.zip", bin: "clangd" } },
    Spec { group: "lsp", windows_only: false, id: "basedpyright", cmd: "basedpyright-langserver", kind: Kind::Npm { package: "basedpyright", bin: "basedpyright-langserver", extra: &[] } },
    Spec { group: "lsp", windows_only: false, id: "gopls", cmd: "gopls", kind: Kind::Go { module: "golang.org/x/tools/gopls", package: "golang.org/x/tools/gopls" } },
    Spec { group: "lsp", windows_only: false, id: "bash-language-server", cmd: "bash-language-server", kind: Kind::Npm { package: "bash-language-server", bin: "bash-language-server", extra: &[] } },
    Spec { group: "lsp", windows_only: false, id: "yaml-language-server", cmd: "yaml-language-server", kind: Kind::Npm { package: "yaml-language-server", bin: "yaml-language-server", extra: &[] } },
    Spec { group: "lsp", windows_only: false, id: "intelephense", cmd: "intelephense", kind: Kind::Npm { package: "intelephense", bin: "intelephense", extra: &[] } },
    Spec { group: "lsp", windows_only: false, id: "lua-language-server", cmd: "lua-language-server", kind: Kind::Github { repo: "LuaLS/lua-language-server", asset: lua_asset, test: if cfg!(windows) { "lua-test.zip" } else { "lua-test.tar.gz" }, bin: "lua-language-server" } },
    Spec { group: "lsp", windows_only: false, id: "taplo", cmd: "taplo", kind: Kind::Github { repo: "tamasfe/taplo", asset: taplo_asset, test: "taplo-test.gz", bin: "taplo" } },
    Spec { group: "lsp", windows_only: false, id: "marksman", cmd: "marksman", kind: Kind::Github { repo: "artempyanykh/marksman", asset: marksman_asset, test: "marksman-test", bin: "marksman" } },
    Spec { group: "lsp", windows_only: false, id: "dockerfile-language-server", cmd: "docker-langserver", kind: Kind::Npm { package: "dockerfile-language-server-nodejs", bin: "docker-langserver", extra: &[] } },
    Spec { group: "lsp", windows_only: false, id: "zls", cmd: "zls", kind: Kind::Github { repo: "zigtools/zls", asset: zls_asset, test: "zls-test.tar.gz", bin: "zls" } },
    Spec { group: "lsp", windows_only: false, id: "svelte-language-server", cmd: "svelteserver", kind: Kind::Npm { package: "svelte-language-server", bin: "svelteserver", extra: &[] } },
    Spec { group: "lsp", windows_only: false, id: "vtsls", cmd: "vtsls", kind: Kind::Npm { package: "@vtsls/language-server", bin: "vtsls", extra: &[] } },
    Spec { group: "lsp", windows_only: false, id: "vue-language-server", cmd: "vue-language-server", kind: Kind::Npm { package: "@vue/language-server", bin: "vue-language-server", extra: &[("@vtsls/language-server", "vtsls"), ("typescript", "")] } },
    Spec { group: "lsp", windows_only: false, id: "ruby-lsp", cmd: "ruby-lsp", kind: Kind::Gem { gem: "ruby-lsp", bin: "ruby-lsp" } },
    Spec { group: "lsp", windows_only: false, id: "jdtls", cmd: "jdtls", kind: Kind::Jdtls },
    Spec { group: "lsp", windows_only: false, id: "kotlin-lsp", cmd: "kotlin-lsp", kind: Kind::Kotlin },
    Spec { group: "lsp", windows_only: false, id: "dart", cmd: "dart", kind: Kind::Dart },
    Spec { group: "other", windows_only: false, id: "flutter", cmd: "flutter", kind: Kind::Flutter },
    Spec { group: "lsp", windows_only: false, id: "csharp-ls", cmd: "csharp-ls", kind: Kind::Dotnet { tool: "csharp-ls" } },
    Spec { group: "lsp", windows_only: false, id: "fsautocomplete", cmd: "fsautocomplete", kind: Kind::Dotnet { tool: "fsautocomplete" } },
    Spec { group: "lsp", windows_only: false, id: "elixir-ls", cmd: "elixir-ls", kind: Kind::Github { repo: "elixir-lsp/elixir-ls", asset: elixir_ls_asset, test: "elixir-ls-test.zip", bin: if cfg!(windows) { "language_server.bat" } else { "language_server.sh" } } },
    Spec { group: "lsp", windows_only: false, id: "gleam", cmd: "gleam", kind: Kind::Github { repo: "gleam-lang/gleam", asset: gleam_asset, test: "gleam-test.tar.gz", bin: "gleam" } },
    Spec { group: "lsp", windows_only: false, id: "vscode-langservers-extracted", cmd: "vscode-html-language-server", kind: Kind::Npm { package: "vscode-langservers-extracted", bin: "vscode-html-language-server", extra: &[("vscode-langservers-extracted", "vscode-css-language-server"), ("vscode-langservers-extracted", "vscode-json-language-server")] } },
    Spec { group: "lsp", windows_only: false, id: "angular-language-server", cmd: "ngserver", kind: Kind::Npm { package: "@angular/language-server", bin: "ngserver", extra: &[] } },
    Spec { group: "lsp", windows_only: false, id: "astro-ls", cmd: "astro-ls", kind: Kind::Npm { package: "@astrojs/language-server", bin: "astro-ls", extra: &[("typescript", "")] } },
    Spec { group: "lsp", windows_only: false, id: "prisma-language-server", cmd: "prisma-language-server", kind: Kind::Npm { package: "@prisma/language-server", bin: "prisma-language-server", extra: &[] } },
    Spec { group: "lsp", windows_only: false, id: "elm-language-server", cmd: "elm-language-server", kind: Kind::Npm { package: "@elm-tooling/elm-language-server", bin: "elm-language-server", extra: &[] } },
    Spec { group: "lsp", windows_only: false, id: "vim-language-server", cmd: "vim-language-server", kind: Kind::Npm { package: "vim-language-server", bin: "vim-language-server", extra: &[] } },
    Spec { group: "lsp", windows_only: false, id: "solidity-language-server", cmd: "nomicfoundation-solidity-language-server", kind: Kind::Npm { package: "@nomicfoundation/solidity-language-server", bin: "nomicfoundation-solidity-language-server", extra: &[] } },
    Spec { group: "lsp", windows_only: false, id: "ansible-language-server", cmd: "ansible-language-server", kind: Kind::Npm { package: "@ansible/ansible-language-server", bin: "ansible-language-server", extra: &[] } },
    Spec { group: "lsp", windows_only: false, id: "fish-lsp", cmd: "fish-lsp", kind: Kind::Npm { package: "fish-lsp", bin: "fish-lsp", extra: &[] } },
    Spec { group: "lsp", windows_only: false, id: "dot-language-server", cmd: "dot-language-server", kind: Kind::Npm { package: "dot-language-server", bin: "dot-language-server", extra: &[] } },
    Spec { group: "lsp", windows_only: false, id: "cucumber-language-server", cmd: "cucumber-language-server", kind: Kind::Npm { package: "@cucumber/language-server", bin: "cucumber-language-server", extra: &[] } },
    Spec { group: "lsp", windows_only: false, id: "awk-language-server", cmd: "awk-language-server", kind: Kind::Npm { package: "awk-language-server", bin: "awk-language-server", extra: &[] } },
    Spec { group: "lsp", windows_only: false, id: "helm_ls", cmd: "helm_ls", kind: Kind::Github { repo: "mrjosh/helm-ls", asset: helm_ls_asset, test: "helm_ls-test", bin: "helm_ls" } },
    Spec { group: "lsp", windows_only: false, id: "jsonnet-language-server", cmd: "jsonnet-language-server", kind: Kind::Github { repo: "grafana/jsonnet-language-server", asset: jsonnet_ls_asset, test: "jsonnet-language-server-test", bin: "jsonnet-language-server" } },
    Spec { group: "lsp", windows_only: false, id: "pses", cmd: "powershell-editor-services", kind: Kind::Pses },
    Spec { group: "lsp", windows_only: false, id: "verible", cmd: "verible-verilog-ls", kind: Kind::Github { repo: "chipsalliance/verible", asset: verible_asset, test: "verible-test.tar.gz", bin: "verible-verilog-ls" } },
    Spec { group: "lsp", windows_only: false, id: "vhdl_ls", cmd: "vhdl_ls", kind: Kind::Github { repo: "VHDL-LS/rust_hdl", asset: vhdl_ls_asset, test: "vhdl_ls-test.zip", bin: "vhdl_ls" } },
    Spec { group: "lsp", windows_only: false, id: "glsl_analyzer", cmd: "glsl_analyzer", kind: Kind::Github { repo: "nolanderc/glsl_analyzer", asset: glsl_analyzer_asset, test: "glsl_analyzer-test.zip", bin: "glsl_analyzer" } },
    Spec { group: "lsp", windows_only: false, id: "wgsl-analyzer", cmd: "wgsl-analyzer", kind: Kind::Github { repo: "wgsl-analyzer/wgsl-analyzer", asset: wgsl_analyzer_asset, test: "wgsl-analyzer-test.gz", bin: "wgsl-analyzer" } },
    Spec { group: "lsp", windows_only: false, id: "neocmakelsp", cmd: "neocmakelsp", kind: Kind::Github { repo: "neocmakelsp/neocmakelsp", asset: neocmakelsp_asset, test: "neocmakelsp-test.tar.gz", bin: "neocmakelsp" } },
    Spec { group: "lsp", windows_only: false, id: "crystalline", cmd: "crystalline", kind: Kind::Github { repo: "elbywan/crystalline", asset: crystalline_asset, test: "crystalline-test.gz", bin: "crystalline" } },
    Spec { group: "lsp", windows_only: false, id: "ols", cmd: "ols", kind: Kind::Github { repo: "DanielGavin/ols", asset: ols_asset, test: "ols-test.zip", bin: if cfg!(windows) { "ols-x86_64-pc-windows-msvc" } else if cfg!(target_arch = "aarch64") { "ols-arm64-unknown-linux-gnu" } else { "ols-x86_64-unknown-linux-gnu" } } },
    Spec { group: "lsp", windows_only: false, id: "nimlangserver", cmd: "nimlangserver", kind: Kind::Github { repo: "nim-lang/langserver", asset: nimlangserver_asset, test: "nimlangserver-test.tar.gz", bin: "nimlangserver" } },
    Spec { group: "lsp", windows_only: false, id: "asm-lsp", cmd: "asm-lsp", kind: Kind::Github { repo: "bergercookie/asm-lsp", asset: asm_lsp_asset, test: "asm-lsp-test.tar.gz", bin: "asm-lsp" } },
    Spec { group: "lsp", windows_only: false, id: "just-lsp", cmd: "just-lsp", kind: Kind::Github { repo: "terror/just-lsp", asset: just_lsp_asset, test: "just-lsp-test.tar.gz", bin: "just-lsp" } },
    Spec { group: "lsp", windows_only: false, id: "starpls", cmd: "starpls", kind: Kind::Github { repo: "withered-magic/starpls", asset: starpls_asset, test: "starpls-test.tar.gz", bin: "starpls" } },
    Spec { group: "lsp", windows_only: false, id: "perlnavigator", cmd: "perlnavigator", kind: Kind::Github { repo: "bscan/PerlNavigator", asset: perlnavigator_asset, test: "perlnavigator-test.zip", bin: "perlnavigator" } },
    Spec { group: "lsp", windows_only: false, id: "lemminx", cmd: "lemminx", kind: Kind::Github { repo: "redhat-developer/vscode-xml", asset: lemminx_asset, test: "lemminx-test.zip", bin: if cfg!(windows) { "lemminx-win32" } else if cfg!(target_arch = "aarch64") { "lemminx-linux-aarch_64" } else { "lemminx-linux-x86_64" } } },
    Spec { group: "lsp", windows_only: false, id: "tailwindcss-language-server", cmd: "tailwindcss-language-server", kind: Kind::Npm { package: "@tailwindcss/language-server", bin: "tailwindcss-language-server", extra: &[] } },
    Spec { group: "lsp", windows_only: false, id: "deno", cmd: "deno", kind: Kind::Github { repo: "denoland/deno", asset: deno_asset, test: "deno-test.zip", bin: "deno" } },
    Spec { group: "other", windows_only: false, id: "bun", cmd: "bun", kind: Kind::Github { repo: "oven-sh/bun", asset: bun_asset, test: "bun-test.zip", bin: "bun" } },
    Spec { group: "lsp", windows_only: false, id: "tinymist", cmd: "tinymist", kind: Kind::Github { repo: "Myriad-Dreamin/tinymist", asset: tinymist_asset, test: "tinymist-test.tar.gz", bin: "tinymist" } },
    Spec { group: "lsp", windows_only: false, id: "texlab", cmd: "texlab", kind: Kind::Github { repo: "latex-lsp/texlab", asset: texlab_asset, test: "texlab-test.tar.gz", bin: "texlab" } },
    Spec { group: "other", windows_only: false, id: "typst", cmd: "typst", kind: Kind::Github { repo: "typst/typst", asset: typst_asset, test: "typst-test.tar.xz", bin: "typst" } },
    Spec { group: "lsp", windows_only: false, id: "terraform-ls", cmd: "terraform-ls", kind: Kind::Hashicorp { product: "terraform-ls" } },
    Spec { group: "lsp", windows_only: false, id: "sqls", cmd: "sqls", kind: Kind::Github { repo: "sqls-server/sqls", asset: sqls_asset, test: "sqls-test.zip", bin: "sqls" } },
    Spec { group: "lsp", windows_only: false, id: "protols", cmd: "protols", kind: Kind::Github { repo: "coder3101/protols", asset: protols_asset, test: "protols-test.tar.gz", bin: "protols" } },
    Spec { group: "lsp", windows_only: false, id: "graphql-lsp", cmd: "graphql-lsp", kind: Kind::Npm { package: "graphql-language-service-cli", bin: "graphql-lsp", extra: &[] } },
    Spec { group: "lsp", windows_only: false, id: "bicep-langserver", cmd: "bicep-langserver", kind: Kind::Github { repo: "Azure/bicep", asset: bicep_asset, test: "bicep-langserver-test.zip", bin: "Bicep.LangServer.dll" } },
    Spec { group: "lsp", windows_only: false, id: "v-analyzer", cmd: "v-analyzer", kind: Kind::Github { repo: "vlang/v-analyzer", asset: v_analyzer_asset, test: "v-analyzer-test.zip", bin: "v-analyzer" } },
    Spec { group: "lsp", windows_only: false, id: "luau-lsp", cmd: "luau-lsp", kind: Kind::Github { repo: "JohnnyMorganz/luau-lsp", asset: luau_lsp_asset, test: "luau-lsp-test.zip", bin: "luau-lsp" } },
    Spec { group: "lsp", windows_only: false, id: "mesonlsp", cmd: "mesonlsp", kind: Kind::Github { repo: "JCWasmx86/mesonlsp", asset: mesonlsp_asset, test: "mesonlsp-test.zip", bin: "mesonlsp" } },
    Spec { group: "lsp", windows_only: false, id: "wat_server", cmd: "wat_server", kind: Kind::Github { repo: "g-plane/wasm-language-tools", asset: wat_server_asset, test: "wat_server-test.zip", bin: "wat_server" } },
    Spec { group: "lsp", windows_only: false, id: "serve-d", cmd: "serve-d", kind: Kind::Github { repo: "Pure-D/serve-d", asset: serve_d_asset, test: "serve-d-test.tar.xz", bin: "serve-d" } },
    Spec { group: "lsp", windows_only: false, id: "ada_language_server", cmd: "ada_language_server", kind: Kind::Github { repo: "AdaCore/ada_language_server", asset: als_asset, test: "als-test.tar.gz", bin: "ada_language_server" } },
    Spec { group: "lsp", windows_only: false, id: "cue", cmd: "cue", kind: Kind::Github { repo: "cue-lang/cue", asset: cue_asset, test: "cue-test.tar.gz", bin: "cue" } },
    Spec { group: "lsp", windows_only: false, id: "nu", cmd: "nu", kind: Kind::Github { repo: "nushell/nushell", asset: nu_asset, test: "nu-test.tar.gz", bin: "nu" } },
    Spec { group: "lsp", windows_only: false, id: "elp", cmd: "elp", kind: Kind::Github { repo: "WhatsApp/erlang-language-platform", asset: elp_asset, test: "elp-test.tar.gz", bin: "elp" } },
    Spec { group: "lsp", windows_only: false, id: "purescript-language-server", cmd: "purescript-language-server", kind: Kind::Npm { package: "purescript-language-server", bin: "purescript-language-server", extra: &[] } },
    Spec { group: "lsp", windows_only: false, id: "rescript-language-server", cmd: "rescript-language-server", kind: Kind::Npm { package: "@rescript/language-server", bin: "rescript-language-server", extra: &[] } },
    Spec { group: "lsp", windows_only: false, id: "mdx-language-server", cmd: "mdx-language-server", kind: Kind::Npm { package: "@mdx-js/language-server", bin: "mdx-language-server", extra: &[("typescript", "")] } },
    Spec { group: "lsp", windows_only: false, id: "clojure-lsp", cmd: "clojure-lsp", kind: Kind::Github { repo: "clojure-lsp/clojure-lsp", asset: clojure_lsp_asset, test: "clojure-lsp-test.zip", bin: "clojure-lsp" } },
    Spec { group: "debug", windows_only: false, id: "codelldb", cmd: "codelldb", kind: Kind::Github { repo: "vadimcn/codelldb", asset: codelldb_asset, test: "codelldb-test.vsix", bin: "codelldb" } },
    Spec { group: "debug", windows_only: false, id: "netcoredbg", cmd: "netcoredbg", kind: Kind::Github { repo: "Samsung/netcoredbg", asset: netcoredbg_asset, test: "netcoredbg-test.tar.gz", bin: "netcoredbg" } },
    Spec { group: "debug", windows_only: false, id: "java-debug", cmd: "java-debug", kind: Kind::Maven { group: "com.microsoft.java", artifact: "com.microsoft.java.debug.plugin" } },
    Spec { group: "debug", windows_only: false, id: "rdbg", cmd: "rdbg", kind: Kind::Gem { gem: "debug", bin: "rdbg" } },
    Spec { group: "debug", windows_only: false, id: "php-debug", cmd: "php-debug", kind: Kind::OpenVsx { namespace: "xdebug", name: "php-debug", script: "out/phpDebug.js" } },
    Spec { group: "debug", windows_only: false, id: "dlv", cmd: "dlv", kind: Kind::Go { module: "github.com/go-delve/delve", package: "github.com/go-delve/delve/cmd/dlv" } },
    Spec { group: "format", windows_only: false, id: "ruff", cmd: "ruff", kind: Kind::Github { repo: "astral-sh/ruff", asset: ruff_asset, test: "ruff-test.tar.gz", bin: "ruff" } },
    Spec { group: "format", windows_only: false, id: "prettier", cmd: "prettier", kind: Kind::Npm { package: "prettier", bin: "prettier", extra: &[("prettier-plugin-svelte", "")] } },
    Spec { group: "format", windows_only: false, id: "stylua", cmd: "stylua", kind: Kind::Github { repo: "JohnnyMorganz/StyLua", asset: stylua_asset, test: "stylua-test.zip", bin: "stylua" } },
    Spec { group: "format", windows_only: false, id: "shellcheck", cmd: "shellcheck", kind: Kind::Github { repo: "koalaman/shellcheck", asset: shellcheck_asset, test: "shellcheck-test.tar.gz", bin: "shellcheck" } },
    Spec { group: "format", windows_only: false, id: "shfmt", cmd: "shfmt", kind: Kind::Github { repo: "mvdan/sh", asset: shfmt_asset, test: "shfmt-test", bin: "shfmt" } },
    Spec { group: "other", windows_only: false, id: "typos", cmd: "typos", kind: Kind::Github { repo: "crate-ci/typos", asset: typos_asset, test: "typos-test.tar.gz", bin: "typos" } },
    Spec { group: "other", windows_only: false, id: "python", cmd: if cfg!(windows) { "python" } else { "python3" }, kind: Kind::Github { repo: "astral-sh/python-build-standalone", asset: python_asset, test: "python-test.tar.gz", bin: if cfg!(windows) { "python" } else { "python3" } } },
    Spec { group: "format", windows_only: false, id: "clang-format", cmd: "clang-format", kind: Kind::Wheel { package: "clang-format", bin: "clang-format" } },
    Spec { group: "format", windows_only: false, id: "google-java-format", cmd: "google-java-format", kind: Kind::Github { repo: "google/google-java-format", asset: gjf_asset, test: "google-java-format-test", bin: "google-java-format" } },
    Spec { group: "format", windows_only: false, id: "ktlint", cmd: "ktlint", kind: Kind::Ktlint },
    Spec { group: "git", windows_only: true, id: "git", cmd: "git", kind: Kind::Github { repo: "git-for-windows/git", asset: mingit_asset, test: "mingit-test.zip", bin: "git" } },
];

fn codelldb_asset(name: &str) -> bool {
    name == if cfg!(windows) {
        "codelldb-win32-x64.vsix"
    } else if cfg!(target_arch = "aarch64") {
        "codelldb-linux-arm64.vsix"
    } else {
        "codelldb-linux-x64.vsix"
    }
}

fn ruff_asset(name: &str) -> bool {
    name == if cfg!(windows) {
        "ruff-x86_64-pc-windows-msvc.zip".to_string()
    } else {
        format!("ruff-{}-unknown-linux-gnu.tar.gz", linux_arch())
    }
}

fn shellcheck_asset(name: &str) -> bool {
    if !name.starts_with("shellcheck-v") {
        return false;
    }
    if cfg!(windows) {
        name.ends_with(".zip")
    } else {
        name.ends_with(&format!(".linux.{}.tar.xz", linux_arch()))
    }
}

fn helm_ls_asset(name: &str) -> bool {
    name == if cfg!(windows) { "helm_ls_windows_amd64.exe" } else if cfg!(target_arch = "aarch64") { "helm_ls_linux_arm64" } else { "helm_ls_linux_amd64" }
}

fn jsonnet_ls_asset(name: &str) -> bool {
    name.starts_with("jsonnet-language-server_") && name.ends_with(if cfg!(windows) { "_windows_amd64.exe" } else if cfg!(target_arch = "aarch64") { "_linux_arm64" } else { "_linux_amd64" })
}

fn pses_asset(name: &str) -> bool {
    name == "PowerShellEditorServices.zip"
}

fn verible_asset(name: &str) -> bool {
    name.starts_with("verible-") && name.ends_with(if cfg!(windows) { "-win64.zip" } else if cfg!(target_arch = "aarch64") { "-linux-static-arm64.tar.gz" } else { "-linux-static-x86_64.tar.gz" })
}

fn vhdl_ls_asset(name: &str) -> bool {
    !cfg!(target_arch = "aarch64") && name == if cfg!(windows) { "vhdl_ls-x86_64-pc-windows-msvc.zip" } else { "vhdl_ls-x86_64-unknown-linux-musl.zip" }
}

fn glsl_analyzer_asset(name: &str) -> bool {
    name == if cfg!(windows) { "x86_64-windows.zip".to_string() } else { format!("{}-linux-musl.zip", linux_arch()) }
}

fn wgsl_analyzer_asset(name: &str) -> bool {
    name == if cfg!(windows) { "wgsl-analyzer-x86_64-pc-windows-msvc.zip" } else if cfg!(target_arch = "aarch64") { "wgsl-analyzer-aarch64-unknown-linux-gnu.gz" } else { "wgsl-analyzer-x86_64-unknown-linux-gnu.gz" }
}

fn neocmakelsp_asset(name: &str) -> bool {
    name == if cfg!(windows) { "neocmakelsp-x86_64-pc-windows-msvc.zip".to_string() } else { format!("neocmakelsp-{}-unknown-linux-musl.tar.gz", linux_arch()) }
}

fn crystalline_asset(name: &str) -> bool {
    !cfg!(windows) && !cfg!(target_arch = "aarch64") && name == "crystalline_x86_64-unknown-linux-musl.gz"
}

fn ols_asset(name: &str) -> bool {
    name == if cfg!(windows) { "ols-x86_64-pc-windows-msvc.zip" } else if cfg!(target_arch = "aarch64") { "ols-arm64-unknown-linux-gnu.zip" } else { "ols-x86_64-unknown-linux-gnu.zip" }
}

fn nimlangserver_asset(name: &str) -> bool {
    name == if cfg!(windows) { "nimlangserver-windows-amd64.zip" } else if cfg!(target_arch = "aarch64") { "nimlangserver-linux-arm64.tar.gz" } else { "nimlangserver-linux-amd64.tar.gz" }
}

fn asm_lsp_asset(name: &str) -> bool {
    !cfg!(windows) && !cfg!(target_arch = "aarch64") && name == "asm-lsp-x86_64-unknown-linux-gnu.tar.gz"
}

fn bicep_asset(name: &str) -> bool {
    name == "bicep-langserver.zip"
}

fn v_analyzer_asset(name: &str) -> bool {
    !cfg!(target_arch = "aarch64") && name == if cfg!(windows) { "v-analyzer-windows-x86_64.zip" } else { "v-analyzer-linux-x86_64.zip" }
}

fn luau_lsp_asset(name: &str) -> bool {
    name == if cfg!(windows) { "luau-lsp-win64.zip" } else if cfg!(target_arch = "aarch64") { "luau-lsp-linux-arm64.zip" } else { "luau-lsp-linux-x86_64.zip" }
}

fn mesonlsp_asset(name: &str) -> bool {
    name == if cfg!(windows) { "mesonlsp-x86_64-pc-windows-gnu.zip" } else if cfg!(target_arch = "aarch64") { "mesonlsp-aarch64-unknown-linux-musl.zip" } else { "mesonlsp-x86_64-unknown-linux-musl.zip" }
}

fn wat_server_asset(name: &str) -> bool {
    !cfg!(target_arch = "aarch64") && name == if cfg!(windows) { "wat_server-x86_64-windows.zip" } else { "wat_server-x86_64-linux.zip" }
}

fn serve_d_asset(name: &str) -> bool {
    !cfg!(target_arch = "aarch64") && name.starts_with("serve-d_") && name.ends_with(if cfg!(windows) { "-windows-x86_64.zip" } else { "-linux-x86_64.tar.xz" })
}

fn als_asset(name: &str) -> bool {
    !cfg!(target_arch = "aarch64") && name.starts_with("als-") && name.ends_with(if cfg!(windows) { "-win32-x64.tar.gz" } else { "-linux-x64.tar.gz" })
}

fn cue_asset(name: &str) -> bool {
    name.starts_with("cue_v") && name.ends_with(if cfg!(windows) { "_windows_amd64.zip" } else if cfg!(target_arch = "aarch64") { "_linux_arm64.tar.gz" } else { "_linux_amd64.tar.gz" })
}

fn nu_asset(name: &str) -> bool {
    name.starts_with("nu-") && name.ends_with(if cfg!(windows) { "-x86_64-pc-windows-msvc.zip" } else if cfg!(target_arch = "aarch64") { "-aarch64-unknown-linux-gnu.tar.gz" } else { "-x86_64-unknown-linux-gnu.tar.gz" })
}

fn otp_release() -> &'static str {
    static OTP: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    OTP.get_or_init(|| {
        let Some(erl) = crate::lsp::find("erl") else { return String::new() };
        command(&erl).args(["-noshell", "-eval", "io:put_chars(erlang:system_info(otp_release)), halt()."]).stdin(Stdio::null()).stderr(Stdio::null()).output().ok()
            .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
            .filter(|v| !v.is_empty() && v.chars().all(|c| c.is_ascii_digit()))
            .unwrap_or_default()
    })
}

fn elp_asset(name: &str) -> bool {
    elp_matches(name, otp_release())
}

fn elp_matches(name: &str, otp: &str) -> bool {
    let start = if cfg!(windows) { "elp-windows-x86_64-pc-windows-msvc-otp-" } else if cfg!(target_arch = "aarch64") { "elp-linux-aarch64-unknown-linux-gnu-otp-" } else { "elp-linux-x86_64-unknown-linux-gnu-otp-" };
    name.strip_prefix(start).and_then(|r| r.strip_suffix(".tar.gz")).is_some_and(|v| otp.is_empty() || v.split('.').next() == Some(otp))
}

fn just_lsp_asset(name: &str) -> bool {
    !cfg!(windows) && !cfg!(target_arch = "aarch64") && name.starts_with("just-lsp-") && name.ends_with("-x86_64-unknown-linux-musl.tar.gz")
}

fn starpls_asset(name: &str) -> bool {
    !cfg!(windows) && name == if cfg!(target_arch = "aarch64") { "starpls-linux-aarch64.tar.gz" } else { "starpls-linux-amd64.tar.gz" }
}

fn perlnavigator_asset(name: &str) -> bool {
    !cfg!(target_arch = "aarch64") && name == if cfg!(windows) { "perlnavigator-win-x86_64.zip" } else { "perlnavigator-linux-x86_64.zip" }
}

fn lemminx_asset(name: &str) -> bool {
    name == if cfg!(windows) { "lemminx-win32.zip" } else if cfg!(target_arch = "aarch64") { "lemminx-linux-aarch_64.zip" } else { "lemminx-linux-x86_64.zip" }
}

fn deno_asset(name: &str) -> bool {
    name == if cfg!(windows) {
        "deno-x86_64-pc-windows-msvc.zip".to_string()
    } else {
        format!("deno-{}-unknown-linux-gnu.zip", linux_arch())
    }
}

fn bun_asset(name: &str) -> bool {
    name == if cfg!(windows) {
        "bun-windows-x64-baseline.zip"
    } else if cfg!(target_arch = "aarch64") {
        "bun-linux-aarch64.zip"
    } else {
        "bun-linux-x64-baseline.zip"
    }
}

fn tinymist_asset(name: &str) -> bool {
    name == if cfg!(windows) {
        "tinymist-x86_64-pc-windows-msvc.zip".to_string()
    } else {
        format!("tinymist-{}-unknown-linux-musl.tar.gz", linux_arch())
    }
}

fn texlab_asset(name: &str) -> bool {
    name == if cfg!(windows) {
        "texlab-x86_64-windows.zip".to_string()
    } else {
        format!("texlab-{}-linux.tar.gz", linux_arch())
    }
}

fn typst_asset(name: &str) -> bool {
    name == if cfg!(windows) {
        "typst-x86_64-pc-windows-msvc.zip".to_string()
    } else {
        format!("typst-{}-unknown-linux-musl.tar.xz", linux_arch())
    }
}

fn sqls_asset(name: &str) -> bool {
    name.starts_with(if cfg!(windows) { "sqls-windows-" } else { "sqls-linux-" }) && name.ends_with(".zip") && !cfg!(target_arch = "aarch64")
}

fn protols_asset(name: &str) -> bool {
    name == if cfg!(windows) {
        "protols-x86_64-pc-windows-msvc.zip".to_string()
    } else {
        format!("protols-{}-unknown-linux-gnu.tar.gz", linux_arch())
    }
}

fn hashicorp_release(product: &str) -> Result<(String, String, String, String), String> {
    if let Some(base) = test_base() {
        let name = format!("{product}-test.zip");
        return Ok((format!("{base}/{name}"), name, String::new(), "test".into()));
    }
    let info: serde_json::Value = serde_json::from_str(&text_of(&format!("https://api.releases.hashicorp.com/v1/releases/{product}/latest"))?).map_err(|e| e.to_string())?;
    let version = info["version"].as_str().ok_or("The HashiCorp release has no version")?.to_string();
    let os = if cfg!(windows) { "windows" } else { "linux" };
    let arch = if cfg!(target_arch = "aarch64") { "arm64" } else { "amd64" };
    let url = info["builds"].as_array().into_iter().flatten()
        .find(|b| b["os"] == os && b["arch"] == arch)
        .and_then(|b| b["url"].as_str())
        .ok_or("There is no build of this tool for this computer")?
        .to_string();
    let name = url.rsplit('/').next().unwrap_or_default().to_string();
    let sums = text_of(info["url_shasums"].as_str().ok_or("The HashiCorp release has no checksums")?)?;
    let sha = sums.lines()
        .find_map(|l| {
            let mut parts = l.split_whitespace();
            let hash = parts.next()?;
            (parts.next()? == name).then(|| hash.to_lowercase())
        })
        .ok_or("The checksum of the download is missing")?;
    Ok((url, name, sha, version))
}

fn elixir_ls_asset(name: &str) -> bool {
    name.starts_with("elixir-ls-v") && name.ends_with(".zip")
}

fn gleam_asset(name: &str) -> bool {
    name.starts_with("gleam-v")
        && name.ends_with(&if cfg!(windows) {
            "-x86_64-pc-windows-msvc.zip".to_string()
        } else {
            format!("-{}-unknown-linux-musl.tar.gz", linux_arch())
        })
}

fn clojure_lsp_asset(name: &str) -> bool {
    name == if cfg!(windows) {
        "clojure-lsp-native-windows-amd64.zip"
    } else if cfg!(target_arch = "aarch64") {
        "clojure-lsp-native-linux-aarch64.zip"
    } else {
        "clojure-lsp-native-static-linux-amd64.zip"
    }
}

fn stylua_asset(name: &str) -> bool {
    name == if cfg!(windows) {
        "stylua-windows-x86_64.zip".to_string()
    } else {
        format!("stylua-linux-{}-musl.zip", linux_arch())
    }
}

fn shfmt_asset(name: &str) -> bool {
    name.starts_with("shfmt_v")
        && name.ends_with(if cfg!(windows) {
            "_windows_amd64.exe"
        } else if cfg!(target_arch = "aarch64") {
            "_linux_arm64"
        } else {
            "_linux_amd64"
        })
}

fn taplo_asset(name: &str) -> bool {
    name == if cfg!(windows) {
        "taplo-windows-x86_64.zip".to_string()
    } else {
        format!("taplo-linux-{}.gz", linux_arch())
    }
}

fn marksman_asset(name: &str) -> bool {
    name == if cfg!(windows) {
        "marksman.exe"
    } else if cfg!(target_arch = "aarch64") {
        "marksman-linux-arm64"
    } else {
        "marksman-linux-x64"
    }
}

fn zls_asset(name: &str) -> bool {
    name == if cfg!(windows) {
        "zls-x86_64-windows.zip".to_string()
    } else {
        format!("zls-{}-linux.tar.xz", linux_arch())
    }
}

fn typos_asset(name: &str) -> bool {
    name.starts_with("typos-v")
        && name.ends_with(if cfg!(windows) {
            "-x86_64-pc-windows-msvc.zip"
        } else if cfg!(target_arch = "aarch64") {
            "-aarch64-unknown-linux-musl.tar.gz"
        } else {
            "-x86_64-unknown-linux-musl.tar.gz"
        })
}

fn python_asset(name: &str) -> bool {
    let triple = if cfg!(windows) { "x86_64-pc-windows-msvc".to_string() } else { format!("{}-unknown-linux-gnu", linux_arch()) };
    let Some(rest) = name.strip_prefix("cpython-") else { return false };
    let version = rest.split('+').next().unwrap_or_default();
    !version.is_empty() && version.chars().all(|c| c.is_ascii_digit() || c == '.') && name.ends_with(&format!("-{triple}-install_only.tar.gz"))
}

fn version_key(name: &str) -> Vec<u64> {
    name.split(|c: char| !c.is_ascii_digit()).filter(|p| !p.is_empty()).map(|p| p.parse().unwrap_or(0)).collect()
}

fn netcoredbg_asset(name: &str) -> bool {
    name == if cfg!(windows) {
        "netcoredbg-win64.zip"
    } else if cfg!(target_arch = "aarch64") {
        "netcoredbg-linux-arm64.tar.gz"
    } else {
        "netcoredbg-linux-amd64.tar.gz"
    }
}

fn gjf_asset(name: &str) -> bool {
    name == if cfg!(windows) {
        "google-java-format_windows-x86-64.exe"
    } else if cfg!(target_arch = "aarch64") {
        "google-java-format_linux-arm64"
    } else {
        "google-java-format_linux-x86-64"
    }
}

fn ktlint_asset(name: &str) -> bool {
    name == "ktlint"
}

fn wheel_tag(name: &str) -> bool {
    if cfg!(windows) {
        name.ends_with("-win_amd64.whl")
    } else {
        name.contains("manylinux") && name.contains(if cfg!(target_arch = "aarch64") { "aarch64" } else { "x86_64" }) && name.ends_with(".whl")
    }
}

fn wheel_release(package: &str) -> Result<(String, String, String), String> {
    let j: serde_json::Value = serde_json::from_str(&text_of(&format!("https://pypi.org/pypi/{package}/json"))?).map_err(|_| "PyPI sent an unexpected answer".to_string())?;
    let version = j["info"]["version"].as_str().unwrap_or_default().to_string();
    for u in j["urls"].as_array().into_iter().flatten() {
        let name = u["filename"].as_str().unwrap_or_default();
        let url = u["url"].as_str().unwrap_or_default();
        if wheel_tag(name) && url.starts_with("https://files.pythonhosted.org/") {
            return Ok((url.to_string(), u["digests"]["sha256"].as_str().unwrap_or_default().to_lowercase(), version));
        }
    }
    Err(format!("PyPI has no {package} build for this computer"))
}

fn dart_release() -> Result<(String, String, String), String> {
    let base = "https://storage.googleapis.com/dart-archive/channels/stable/release";
    let j: serde_json::Value = serde_json::from_str(&text_of(&format!("{base}/latest/VERSION"))?).map_err(|_| "The Dart site sent an unexpected answer".to_string())?;
    let version = j["version"].as_str().filter(|v| v.chars().all(|c| c.is_ascii_digit() || c == '.')).ok_or("The Dart site sent no version")?.to_string();
    let file = if cfg!(windows) {
        "dartsdk-windows-x64-release.zip"
    } else if cfg!(target_arch = "aarch64") {
        "dartsdk-linux-arm64-release.zip"
    } else {
        "dartsdk-linux-x64-release.zip"
    };
    let url = format!("{base}/{version}/sdk/{file}");
    let sha = text_of(&format!("{url}.sha256sum")).ok().and_then(|t| t.split_whitespace().next().map(|s| s.to_lowercase())).filter(|s| s.len() == 64).unwrap_or_default();
    Ok((url, sha, version))
}

fn flutter_release() -> Result<(String, String, String), String> {
    if cfg!(target_arch = "aarch64") && !cfg!(windows) {
        return Err("Flutter has no official build for Linux on ARM; install it with your system's package manager".into());
    }
    let os = if cfg!(windows) { "windows" } else { "linux" };
    let j: serde_json::Value = serde_json::from_str(&text_of(&format!("https://storage.googleapis.com/flutter_infra_release/releases/releases_{os}.json"))?)
        .map_err(|_| "The Flutter site sent an unexpected answer".to_string())?;
    let base = j["base_url"].as_str().ok_or("The Flutter release list has no download address")?;
    let hash = j["current_release"]["stable"].as_str().ok_or("The Flutter release list has no stable release")?;
    let r = j["releases"].as_array().into_iter().flatten()
        .find(|r| r["hash"] == hash && r["channel"] == "stable" && (r["dart_sdk_arch"].is_null() || r["dart_sdk_arch"] == "x64"))
        .ok_or("The stable Flutter release is missing from the list")?;
    let archive = r["archive"].as_str().ok_or("The Flutter release has no archive")?;
    let sha = r["sha256"].as_str().unwrap_or_default().to_lowercase();
    let version = r["version"].as_str().unwrap_or_default().to_string();
    Ok((format!("{base}/{archive}"), sha, version))
}

fn mingit_asset(name: &str) -> bool {
    name.starts_with("MinGit-") && name.ends_with("-64-bit.zip") && !name.contains("busybox")
}

fn spec(id: &str) -> Result<&'static Spec, String> {
    SPECS.iter().find(|s| s.id == id).ok_or_else(|| format!("Unknown add-on: {id}"))
}

fn home() -> Result<PathBuf, String> {
    crate::secrets::data("tools").ok_or_else(|| "The app data folder is not ready".to_string())
}

fn test_base() -> Option<String> {
    std::env::var("COOPER_TOOLS_DOWNLOAD").ok().map(|b| b.trim_end_matches('/').to_string())
}

#[derive(Serialize, serde::Deserialize, Clone, Default)]
struct Launch {
    command: String,
    args: Vec<String>,
    version: String,
    #[serde(default)]
    env: HashMap<String, String>,
    #[serde(default)]
    extra: HashMap<String, String>,
}

fn manifest() -> HashMap<String, Launch> {
    home().ok().and_then(|h| fs::read_to_string(h.join("servers.json")).ok()).and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

fn save_manifest(m: &HashMap<String, Launch>) -> Result<(), String> {
    let h = home()?;
    fs::create_dir_all(&h).map_err(|e| e.to_string())?;
    fs::write(h.join("servers.json"), serde_json::to_string_pretty(m).unwrap_or_default()).map_err(|e| e.to_string())
}

fn alive(l: &Launch) -> bool {
    Path::new(&l.command).is_file() && l.args.iter().all(|a| a.contains('{') || !Path::new(a).is_absolute() || Path::new(a).exists())
}

fn node_major(node: &Path) -> u32 {
    command(node).arg("--version").stdin(Stdio::null()).stderr(Stdio::null()).output().ok()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().trim_start_matches('v').split('.').next().unwrap_or("0").parse().unwrap_or(0))
        .unwrap_or(0)
}

fn own_node() -> Option<(PathBuf, PathBuf)> {
    let root = home().ok()?.join("node");
    let (node, cli) = if cfg!(windows) {
        (root.join("node.exe"), root.join("node_modules").join("npm").join("bin").join("npm-cli.js"))
    } else {
        (root.join("bin").join("node"), root.join("lib").join("node_modules").join("npm").join("bin").join("npm-cli.js"))
    };
    (node.is_file() && cli.is_file()).then_some((node, cli))
}

fn system_node() -> Option<(PathBuf, PathBuf)> {
    let node = crate::lsp::find("node")?;
    if node_major(&node) < 18 {
        return None;
    }
    let real = fs::canonicalize(&node).unwrap_or_else(|_| node.clone());
    let dir = real.parent()?.to_path_buf();
    let tail = Path::new("node_modules").join("npm").join("bin").join("npm-cli.js");
    let cli = [dir.join(&tail), dir.join("..").join("lib").join(&tail), PathBuf::from("/usr/lib").join(&tail), PathBuf::from("/usr/local/lib").join(&tail)]
        .into_iter()
        .find(|p| p.is_file())?;
    Some((real, cli))
}

fn node_ready() -> Option<(PathBuf, PathBuf)> {
    own_node().or_else(system_node)
}

pub(crate) fn npx_ready() -> Option<(PathBuf, PathBuf)> {
    let (node, npm) = node_ready()?;
    let npx = npm.with_file_name("npx-cli.js");
    npx.is_file().then_some((node, npx))
}

pub(crate) fn npx_install(channel: &Channel<String>) -> Result<(PathBuf, PathBuf), String> {
    if let Some(found) = npx_ready() {
        return Ok(found);
    }
    let (node, npm) = install_node(channel)?;
    let npx = npm.with_file_name("npx-cli.js");
    if !npx.is_file() {
        return Err("Node.js was set up, but npx is missing from it".into());
    }
    Ok((node, npx))
}

fn toolchain(s: &Spec) -> Option<&'static str> {
    if s.id == "elixir-ls" {
        return Some("elixir");
    }
    if s.id == "flutter" {
        return Some("git");
    }
    if s.id == "pses" {
        return Some(if cfg!(windows) { "powershell" } else { "pwsh" });
    }
    if s.id == "nimlangserver" {
        return Some("nim");
    }
    if s.id == "crystalline" {
        return Some("crystal");
    }
    if s.id == "bicep-langserver" {
        return Some("dotnet");
    }
    if s.id == "elp" {
        return Some("erl");
    }
    if s.id == "perlnavigator" {
        return Some("perl");
    }
    match s.kind {
        Kind::Go { .. } => Some("go"),
        Kind::Dotnet { .. } => Some("dotnet"),
        Kind::Gem { .. } => Some("ruby"),
        _ => None,
    }
}

fn supported(s: &Spec) -> bool {
    if s.windows_only && !cfg!(windows) && test_base().is_none() {
        return false;
    }
    s.id != "clangd" || cfg!(windows) || cfg!(target_arch = "x86_64")
}

fn launch_of(cmd: &str) -> Option<Launch> {
    manifest().remove(cmd).filter(alive)
}

pub fn program(cmd: &str) -> String {
    if crate::fetch::on_path(cmd).is_some() {
        return cmd.to_string();
    }
    launch_of(cmd).filter(|l| l.args.is_empty()).map(|l| l.command).unwrap_or_else(|| cmd.to_string())
}

pub fn extra_path() -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    for l in manifest().values().filter(|l| alive(l) && l.args.is_empty() && !l.command.ends_with(".jar")) {
        if let Some(d) = Path::new(&l.command).parent() {
            if !dirs.iter().any(|x| x == d) {
                dirs.push(d.to_path_buf());
            }
        }
    }
    dirs
}

#[derive(Serialize)]
pub struct Server {
    id: &'static str,
    cmd: &'static str,
    group: &'static str,
    kind: &'static str,
    installed: bool,
    version: String,
    needs: String,
    supported: bool,
    node: bool,
    system: bool,
    broken: bool,
    source: String,
}

#[derive(Serialize)]
pub struct Status {
    servers: Vec<Server>,
    launch: HashMap<String, Launch>,
    installing: bool,
}

#[tauri::command]
pub async fn tools_status() -> Status {
    tauri::async_runtime::spawn_blocking(|| {
        let m = manifest();
        let launch: HashMap<String, Launch> = m.iter().filter(|(_, l)| alive(l)).map(|(k, l)| (k.clone(), l.clone())).collect();
        let node = node_ready().is_some();
        let servers = SPECS
            .iter()
            .map(|s| {
                let needs = toolchain(s).filter(|t| crate::lsp::find(t).is_none()).unwrap_or_default().to_string();
                Server {
                    id: s.id,
                    cmd: s.cmd,
                    group: s.group,
                    kind: match s.kind { Kind::Github { .. } => "github", Kind::Npm { .. } => "npm", Kind::Go { .. } => "go", Kind::Dotnet { .. } => "dotnet", Kind::Gem { .. } => "gem", Kind::Jdtls => "jdtls", Kind::Kotlin => "kotlin", Kind::Maven { .. } => "maven", Kind::OpenVsx { .. } => "openvsx", Kind::Wheel { .. } => "pypi", Kind::Ktlint => "github", Kind::Dart => "dart", Kind::Hashicorp { .. } => "hashicorp", Kind::Flutter => "flutter", Kind::Pses => "github" },
                    installed: launch.contains_key(s.cmd),
                    version: launch.get(s.cmd).map(|l| l.version.clone()).unwrap_or_default(),
                    needs,
                    supported: supported(s),
                    node,
                    system: crate::lsp::find(s.cmd).is_some_and(|p| !p.starts_with(home().unwrap_or_default())),
                    broken: m.get(s.cmd).is_some_and(|l| !alive(l)),
                    source: m.get(s.cmd).and_then(|l| l.extra.get("source").cloned()).unwrap_or_default(),
                }
            })
            .collect();
        Status { servers, launch, installing: INSTALLING.load(Ordering::SeqCst) }
    })
    .await
    .unwrap_or(Status { servers: vec![], launch: HashMap::new(), installing: false })
}

fn github_json(url: &str) -> Result<serde_json::Value, String> {
    let api = url.starts_with("https://api.github.com/");
    let token = if api { crate::github::token() } else { None };
    let mut cmd = command("curl");
    cmd.args(["-fsSL", "--max-time", "30", "-H", "user-agent: Cooper-Studio"]);
    if api {
        cmd.args(["-H", "accept: application/vnd.github+json"]);
    }
    if token.is_some() {
        cmd.args(["-H", "@-"]);
    }
    cmd.arg(url).stdin(if token.is_some() { Stdio::piped() } else { Stdio::null() }).stdout(Stdio::piped()).stderr(Stdio::null());
    let mut child = cmd.spawn().map_err(|e| format!("curl could not start: {e}"))?;
    if let (Some(t), Some(mut stdin)) = (token, child.stdin.take()) {
        let _ = std::io::Write::write_all(&mut stdin, format!("authorization: Bearer {t}\n").as_bytes());
    }
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err("Could not reach the download site".into());
    }
    serde_json::from_slice(&out.stdout).map_err(|_| "The download site sent an unexpected answer".to_string())
}

fn unpercent(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

type Hit = (String, String, String, String);
type Asset = (String, String, String);

fn release_page(repo: &str) -> Result<(String, Vec<Asset>), String> {
    let out = command("curl")
        .args(["-sS", "-o", if cfg!(windows) { "NUL" } else { "/dev/null" }, "--max-time", "30", "-w", "%{redirect_url}", &format!("https://github.com/{repo}/releases/latest")])
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .map_err(|e| format!("curl could not start: {e}"))?;
    let target = String::from_utf8_lossy(&out.stdout).to_string();
    let tag = target.split("/releases/tag/").nth(1).map(|t| t.trim().to_string()).filter(|t| !t.is_empty()).ok_or("Could not reach GitHub")?;
    let html = text_of(&format!("https://github.com/{repo}/releases/expanded_assets/{tag}"))?;
    let marker = format!("href=\"/{repo}/releases/download/");
    let assets = html
        .split("<li")
        .filter_map(|block| {
            let rest = block.split(&marker).nth(1)?;
            let path = rest.split('"').next()?;
            let name = unpercent(path.rsplit('/').next()?);
            let sha = block.split("sha256:").nth(1).map(|h| h.chars().take_while(|c| c.is_ascii_hexdigit()).collect::<String>()).filter(|h| h.len() == 64).unwrap_or_default();
            Some((name, format!("https://github.com/{repo}/releases/download/{path}"), sha.to_lowercase()))
        })
        .collect();
    Ok((tag, assets))
}

fn release_assets(release: &serde_json::Value, prefix: &str) -> Vec<Asset> {
    release["assets"].as_array().into_iter().flatten()
        .filter_map(|a| {
            let name = a["name"].as_str()?;
            let url = a["browser_download_url"].as_str()?;
            let sha = a["digest"].as_str().and_then(|d| d.strip_prefix("sha256:")).unwrap_or_default().to_lowercase();
            url.starts_with(prefix).then(|| (name.to_string(), url.to_string(), sha))
        })
        .collect()
}

fn published(release: &serde_json::Value) -> bool {
    release["draft"].as_bool() != Some(true) && release["prerelease"].as_bool() != Some(true)
}

fn guess_score(name: &str, bin: &str) -> Option<i32> {
    let n = name.to_lowercase();
    const SKIP_END: [&str; 27] = [".sha256", ".sha256sum", ".sha512", ".sha1", ".md5", ".sig", ".asc", ".pem", ".sbom", ".json", ".txt", ".jsonl", ".deb", ".rpm", ".apk", ".msi", ".dmg", ".pkg", ".vsix", ".whl", ".nupkg", ".snupkg", ".appimage", ".snap", ".7z", ".zst", ".tar"];
    const SKIP_WORD: [&str; 7] = ["debug", "symbols", "source", "src", "dbg", "checksums", "pdb"];
    if SKIP_END.iter().any(|e| n.ends_with(e)) || (n.ends_with(".xz") && !n.ends_with(".tar.xz")) || (n.ends_with(".bz2") && !n.ends_with(".tar.bz2")) {
        return None;
    }
    let norm = n.replace("x86_64", "x64").replace("x86-64", "x64").replace("amd64", "x64").replace("aarch64", "arm64");
    let words: Vec<&str> = norm.split(|c: char| !c.is_ascii_alphanumeric()).filter(|w| !w.is_empty()).collect();
    if words.iter().any(|w| SKIP_WORD.contains(w)) {
        return None;
    }
    let has = |list: &[&str]| words.iter().any(|w| list.contains(w));
    let linux = ["linux", "gnu", "musl"];
    let windows = ["windows", "win", "win32", "win64", "msvc", "mingw"];
    let mac = ["darwin", "macos", "mac", "apple", "osx", "universal"];
    let elsewhere = ["freebsd", "netbsd", "openbsd", "android", "ios", "illumos", "solaris", "wasm", "wasi", "alpine"];
    let not_mac = ["linux", "gnu", "musl", "windows", "win", "win32", "win64", "msvc", "mingw"];
    let ok = if cfg!(target_os = "macos") {
        has(&mac) && !has(&not_mac) && !has(&elsewhere)
    } else {
        let (mine, other): (&[&str], &[&str]) = if cfg!(windows) { (&windows, &linux) } else { (&linux, &windows) };
        has(mine) && !has(other) && !has(&mac) && !has(&elsewhere)
    };
    if !ok {
        return None;
    }
    let (arch, foreign_arch): (&str, &[&str]) = if cfg!(target_arch = "aarch64") {
        ("arm64", &["x64", "x86", "i386", "i686", "386", "arm", "armv7", "armhf", "armv6", "armel", "riscv64", "ppc64le", "ppc64", "s390x", "loong64", "loongarch64", "mips", "mips64"])
    } else {
        ("x64", &["arm64", "x86", "i386", "i686", "386", "arm", "armv7", "armhf", "armv6", "armel", "riscv64", "ppc64le", "ppc64", "s390x", "loong64", "loongarch64", "mips", "mips64", "32bit"])
    };
    let universal = cfg!(target_os = "macos") && words.contains(&"universal");
    if has(foreign_arch) && !universal {
        return None;
    }
    let mut score = 10;
    if words.contains(&arch) {
        score += 4;
    } else if universal {
        score += 3;
    }
    if !bin.is_empty() && n.contains(&bin.to_lowercase()) {
        score += 3;
    }
    if words.contains(&"gnu") {
        score += 2;
    } else if words.contains(&"musl") || words.contains(&"static") {
        score += 1;
    }
    if cfg!(windows) && n.ends_with(".zip") {
        score += 1;
    }
    Some(score)
}

fn for_this_os(name: &str) -> bool {
    if !cfg!(target_os = "macos") {
        return true;
    }
    let n = name.to_lowercase();
    let words: Vec<&str> = n.split(|c: char| !c.is_ascii_alphanumeric()).filter(|w| !w.is_empty()).collect();
    !words.iter().any(|w| ["linux", "gnu", "musl", "windows", "win32", "win64", "msvc", "mingw"].contains(w)) && !n.ends_with(".exe")
}

fn rank(assets: &[Asset], tag: &str, asset: fn(&str) -> bool, bin: &str) -> Vec<Hit> {
    let hit = |a: &Asset| (a.1.clone(), a.0.clone(), a.2.clone(), tag.to_string());
    let mut exact: Vec<&Asset> = assets.iter().filter(|a| asset(&a.0) && for_this_os(&a.0)).collect();
    if !exact.is_empty() {
        exact.sort_by_key(|a| std::cmp::Reverse(version_key(&a.0)));
        return exact.into_iter().map(hit).collect();
    }
    let mut guessed: Vec<(i32, &Asset)> = assets.iter().filter_map(|a| guess_score(&a.0, bin).map(|sc| (sc, a))).collect();
    guessed.sort_by_key(|(sc, _)| std::cmp::Reverse(*sc));
    guessed.into_iter().take(3).map(|(_, a)| hit(a)).collect()
}

fn github_candidates(repo: &str, asset: fn(&str) -> bool, bin: &str, test: &str) -> Result<Vec<Hit>, String> {
    if let Some(base) = test_base() {
        if let Some(list) = text_of(&format!("{base}/releases-{}.json", repo.replace('/', "_"))).ok().and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok()) {
            let prefix = format!("{base}/");
            return list.as_array().into_iter().flatten().filter(|r| published(r))
                .map(|r| rank(&release_assets(r, &prefix), r["tag_name"].as_str().unwrap_or_default(), asset, bin))
                .find(|c| !c.is_empty())
                .ok_or_else(|| "No ready-made build for this computer was found on GitHub".to_string());
        }
        return Ok(vec![(format!("{base}/{test}"), test.to_string(), String::new(), "test".into())]);
    }
    let prefix = format!("https://github.com/{repo}/releases/download/");
    let latest = github_json(&format!("https://api.github.com/repos/{repo}/releases/latest"));
    let first = match &latest {
        Ok(r) if published(r) => rank(&release_assets(r, &prefix), r["tag_name"].as_str().unwrap_or_default(), asset, bin),
        Ok(_) => vec![],
        Err(_) => release_page(repo).map(|(tag, assets)| rank(&assets, &tag, asset, bin)).unwrap_or_default(),
    };
    if !first.is_empty() {
        return Ok(first);
    }
    let list = github_json(&format!("https://api.github.com/repos/{repo}/releases?per_page=30"))?;
    list.as_array().into_iter().flatten().filter(|r| published(r))
        .map(|r| rank(&release_assets(r, &prefix), r["tag_name"].as_str().unwrap_or_default(), asset, bin))
        .find(|c| !c.is_empty())
        .ok_or_else(|| "No ready-made build for this computer was found on GitHub".to_string())
}

fn latest_asset(repo: &str, asset: fn(&str) -> bool, test: &str) -> Result<Hit, String> {
    github_candidates(repo, asset, "", test)?.into_iter().next().ok_or_else(|| "No ready-made build for this computer was found on GitHub".to_string())
}

fn starts(path: &Path) -> Result<(), String> {
    let mut child = command(path).arg("--version").stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped()).spawn()
        .map_err(|e| format!("The downloaded program does not run on this computer ({e})"))?;
    let begun = std::time::Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                let mut err = String::new();
                if let Some(mut e) = child.stderr.take() {
                    let _ = std::io::Read::read_to_string(&mut e, &mut err);
                }
                let broken = matches!(status.code(), Some(126) | Some(127) | Some(-1073741515) | Some(-1073741701))
                    || ["error while loading shared libraries", "cannot execute", "Exec format error", "version `GLIBC", "not found (required by"].iter().any(|m| err.contains(m));
                return if broken { Err(format!("The downloaded program does not run on this computer: {}", err.lines().next().unwrap_or("it could not start").trim())) } else { Ok(()) };
            }
            Ok(None) if begun.elapsed() > std::time::Duration::from_secs(5) => {
                let _ = child.kill();
                let _ = child.wait();
                return Ok(());
            }
            Ok(None) => std::thread::sleep(std::time::Duration::from_millis(100)),
            Err(e) => return Err(e.to_string()),
        }
    }
}

fn vsx_backup(s: &Spec) -> Option<(&'static str, &'static str, &'static str)> {
    let bin = match &s.kind { Kind::Github { bin, .. } => *bin, _ => "" };
    Some(match s.id {
        "rust-analyzer" => ("rust-lang", "rust-analyzer", "rust-analyzer"),
        "lua-language-server" => ("sumneko", "lua", "lua-language-server"),
        "tinymist" => ("myriad-dreamin", "tinymist", "tinymist"),
        "wgsl-analyzer" => ("wgsl-analyzer", "wgsl-analyzer", "wgsl-analyzer"),
        "luau-lsp" => ("JohnnyMorganz", "luau-lsp", "server"),
        "elp" if !cfg!(windows) => ("erlang-language-platform", "erlang-language-platform", "elp"),
        "ruff" => ("charliermarsh", "ruff", "ruff"),
        "shellcheck" => ("timonwong", "shellcheck", "shellcheck"),
        "lemminx" => ("redhat", "vscode-xml", bin),
        _ => return None,
    })
}

fn vsx_platform() -> &'static str {
    if cfg!(windows) { "win32-x64" } else if cfg!(target_arch = "aarch64") { "linux-arm64" } else { "linux-x64" }
}

fn install_from_vsx(s: &Spec, home: &Path, channel: &Channel<String>) -> Result<Vec<(String, Launch)>, String> {
    let (namespace, name, file) = vsx_backup(s).ok_or("No other download source is known")?;
    send(channel, serde_json::json!({ "phase": "find" }));
    let (url, sha, version) = match test_base() {
        Some(base) => (format!("{base}/{}-vsx.vsix", s.id), String::new(), test_latest(s.id).unwrap_or_else(|| "test".into())),
        None => openvsx_release(namespace, name, Some(vsx_platform()))?,
    };
    let vsix = home.join(format!("{}.vsix", s.id));
    fetch_file(&url, &vsix, &sha, channel)?;
    send(channel, serde_json::json!({ "phase": "extract" }));
    let target = home.join(s.id);
    let _ = fs::remove_dir_all(&target);
    extract(&vsix, &target)?;
    let _ = fs::remove_file(&vsix);
    let runnable = if file.contains('.') { file.to_string() } else { exe(file) };
    let path = find_dir_with(&target, &runnable, 8).map(|d| d.join(&runnable)).ok_or_else(|| format!("The Open VSX package did not contain {file}"))?;
    make_runnable(&path);
    if let Err(e) = starts(&path) {
        let _ = fs::remove_dir_all(&target);
        return Err(e);
    }
    let mut extra = HashMap::new();
    extra.insert("source".to_string(), "open-vsx".to_string());
    Ok(vec![(s.cmd.to_string(), Launch { command: path.to_string_lossy().into(), version, extra, ..Default::default() })])
}

fn place_download(hit: &Hit, bin: &str, work: &Path, target: &Path, channel: &Channel<String>) -> Result<PathBuf, String> {
    let (url, name, sha, _) = hit;
    let runnable = if bin.contains('.') { bin.to_string() } else { exe(bin) };
    fs::create_dir_all(work).map_err(|e| e.to_string())?;
    let file = work.join(name);
    fetch_file(url, &file, sha, channel)?;
    send(channel, serde_json::json!({ "phase": "extract" }));
    let staging = work.join(format!("{}-staging", target.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default()));
    let _ = fs::remove_dir_all(&staging);
    extract(&file, &staging)?;
    let _ = fs::remove_file(&file);
    let _ = fs::remove_dir_all(target);
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    if staging.join("server").is_file() && fs::read_dir(&staging).map(|d| d.count()).unwrap_or(0) == 1 {
        fs::create_dir_all(target).map_err(|e| e.to_string())?;
        fs::rename(staging.join("server"), target.join(&runnable)).map_err(|e| e.to_string())?;
        let _ = fs::remove_dir_all(&staging);
    } else {
        fs::rename(&staging, target).map_err(|e| e.to_string())?;
    }
    let dir = find_dir_with(target, &runnable, 6).ok_or_else(|| format!("The download did not contain {bin}"))?;
    let path = dir.join(&runnable);
    if runnable.ends_with(".dll") {
        return Ok(path);
    }
    make_runnable(&path);
    if let Err(e) = starts(&path) {
        let _ = fs::remove_dir_all(target);
        return Err(e);
    }
    Ok(path)
}

fn install_github_hit(s: &Spec, home: &Path, hit: &Hit, bin: &str, channel: &Channel<String>) -> Result<Vec<(String, Launch)>, String> {
    let tag = if test_base().is_some() { test_latest(s.id).unwrap_or_else(|| hit.3.clone()) } else { hit.3.clone() };
    let path = place_download(hit, bin, home, &home.join(s.id), channel)?;
    if bin.ends_with(".dll") {
        let dotnet = crate::lsp::find("dotnet").ok_or("The .NET runtime is not installed")?;
        return Ok(vec![(s.cmd.to_string(), Launch { command: dotnet.to_string_lossy().into(), args: vec![path.to_string_lossy().into()], version: tag, ..Default::default() })]);
    }
    Ok(vec![(s.cmd.to_string(), Launch { command: path.to_string_lossy().into(), version: tag, ..Default::default() })])
}

fn any_asset(_: &str) -> bool {
    false
}

pub(crate) fn valid_repo(repo: &str) -> bool {
    let mut parts = repo.split('/');
    let ok = |p: Option<&str>| p.is_some_and(|p| !p.is_empty() && p != "." && p != ".." && p.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c)));
    ok(parts.next()) && ok(parts.next()) && parts.next().is_none()
}

pub(crate) fn install_for_extension(extension: &str, cmd: &str, repo: &str, bin: &str, into: &Path, channel: &Channel<String>) -> Result<String, String> {
    if !valid_repo(repo) {
        return Err(format!("\"{repo}\" is not a GitHub repository name (owner/name)"));
    }
    guarded(&INSTALLING, &CANCEL, "Add-ons", || {
        send(channel, serde_json::json!({ "phase": "find" }));
        let hits = github_candidates(repo, any_asset, bin, &format!("{cmd}-test.tar.gz"))?;
        let mut last = String::from("No ready-made build for this computer was found on GitHub");
        for hit in hits.iter().take(3) {
            match place_download(hit, bin, &home()?, &into.join(cmd), channel) {
                Ok(path) => {
                    let mut extra = HashMap::new();
                    extra.insert("extension".to_string(), extension.to_string());
                    let mut m = manifest();
                    m.insert(cmd.to_string(), Launch { command: path.to_string_lossy().into(), version: hit.3.clone(), extra, ..Default::default() });
                    save_manifest(&m)?;
                    send(channel, serde_json::json!({ "phase": "done" }));
                    return Ok(hit.3.clone());
                }
                Err(e) if CANCEL.load(Ordering::SeqCst) || e.to_lowercase().contains("cancel") => return Err(e),
                Err(e) => last = e,
            }
        }
        Err(last)
    })
}

pub(crate) fn forget_extension(extension: &str) {
    let mut m = manifest();
    let before = m.len();
    m.retain(|_, l| l.extra.get("extension").map(|e| e.as_str()) != Some(extension));
    if m.len() != before {
        let _ = save_manifest(&m);
    }
}

fn fetch_file(url: &str, file: &Path, sha: &str, channel: &Channel<String>) -> Result<(), String> {
    let total = remote_size(url).unwrap_or(0);
    download(url, file, total, 1, 1, &CANCEL, channel)?;
    if !sha.is_empty() {
        send(channel, serde_json::json!({ "phase": "verify" }));
        let got = match sha.strip_prefix("sha1:") {
            Some(_) => crate::fetch::hash_of(file, "SHA1").map(|h| format!("sha1:{h}")),
            None => sha256_of(file),
        };
        if got.as_deref() != Some(sha) {
            let _ = fs::remove_file(file);
            return Err("The download was damaged; try again".into());
        }
    }
    Ok(())
}

fn extract(file: &Path, into: &Path) -> Result<(), String> {
    let name = file.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    if name.ends_with(".gz") && !name.ends_with(".tar.gz") {
        let _ = fs::remove_dir_all(into);
        fs::create_dir_all(into).map_err(|e| e.to_string())?;
        let out = fs::File::create(into.join("server")).map_err(|e| e.to_string())?;
        let ok = command("gzip").arg("-dc").arg(file).stdin(Stdio::null()).stdout(out).stderr(Stdio::null()).status().map(|s| s.success()).unwrap_or(false);
        return if ok { Ok(()) } else { Err("Unpacking failed: gzip is missing".into()) };
    }
    let zip = name.ends_with(".zip") || name.ends_with(".vsix");
    let archive = zip || [".tar.gz", ".tgz", ".tar.xz", ".tar.bz2"].iter().any(|e| name.ends_with(e));
    if !archive {
        let _ = fs::remove_dir_all(into);
        fs::create_dir_all(into).map_err(|e| e.to_string())?;
        return fs::copy(file, into.join("server")).map(|_| ()).map_err(|e| e.to_string());
    }
    if cfg!(windows) && name.ends_with(".vsix") {
        let copy = file.with_extension("zip");
        fs::rename(file, &copy).map_err(|e| e.to_string())?;
        let r = unpack(&copy, into);
        let _ = fs::remove_file(&copy);
        return r;
    }
    if cfg!(windows) || !zip {
        return unpack(file, into);
    }
    let tries: [(&str, Vec<String>); 3] = [
        ("unzip", vec!["-q".into(), "-o".into(), file.to_string_lossy().into(), "-d".into(), into.to_string_lossy().into()]),
        ("bsdtar", vec!["-xf".into(), file.to_string_lossy().into(), "-C".into(), into.to_string_lossy().into()]),
        ("python3", vec!["-m".into(), "zipfile".into(), "-e".into(), file.to_string_lossy().into(), into.to_string_lossy().into()]),
    ];
    for (program, args) in tries {
        let _ = fs::remove_dir_all(into);
        let _ = fs::create_dir_all(into);
        if command(program).args(&args).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status().map(|s| s.success()).unwrap_or(false) {
            return Ok(());
        }
    }
    Err("Unpacking the zip file needs unzip, bsdtar or Python".into())
}

fn run(mut cmd: Command, what: &str) -> Result<(), String> {
    let mut child = cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped()).spawn().map_err(|e| format!("{what} could not start: {e}"))?;
    let mut err = child.stderr.take();
    let reader = std::thread::spawn(move || {
        let mut s = String::new();
        if let Some(e) = err.as_mut() {
            let _ = std::io::Read::read_to_string(e, &mut s);
        }
        s
    });
    loop {
        if CANCEL.load(Ordering::SeqCst) {
            let _ = child.kill();
            let _ = child.wait();
            return Err("Cancelled".into());
        }
        match child.try_wait() {
            Ok(Some(status)) => {
                let text = reader.join().unwrap_or_default();
                if status.success() {
                    return Ok(());
                }
                let last = text.lines().map(str::trim).filter(|l| !l.is_empty()).last().unwrap_or("").to_string();
                return Err(format!("{what} failed{}", if last.is_empty() { String::new() } else { format!(": {last}") }));
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(150)),
            Err(e) => return Err(e.to_string()),
        }
    }
}

fn install_node(channel: &Channel<String>) -> Result<(PathBuf, PathBuf), String> {
    let home = home()?;
    let (url, sha) = if let Some(base) = test_base() {
        (format!("{base}/node-test.tar.gz"), String::new())
    } else {
        let list = github_json("https://nodejs.org/dist/index.json")?;
        let v = list.as_array().into_iter().flatten().find(|r| r["lts"].is_string()).and_then(|r| r["version"].as_str()).ok_or("Could not find a Node.js release")?.to_string();
        let file = if cfg!(windows) {
            format!("node-{v}-win-x64.zip")
        } else if cfg!(target_arch = "aarch64") {
            format!("node-{v}-linux-arm64.tar.gz")
        } else {
            format!("node-{v}-linux-x64.tar.gz")
        };
        let out = command("curl").args(["-fsSL", "--max-time", "30", &format!("https://nodejs.org/dist/{v}/SHASUMS256.txt")]).stdin(Stdio::null()).stderr(Stdio::null()).output().map_err(|e| e.to_string())?;
        let sums = String::from_utf8_lossy(&out.stdout).to_string();
        let sha = sums.lines().find(|l| l.ends_with(&format!("  {file}"))).and_then(|l| l.split_whitespace().next()).ok_or("Could not check the Node.js download")?.to_lowercase();
        (format!("https://nodejs.org/dist/{v}/{file}"), sha)
    };
    send(channel, serde_json::json!({ "phase": "node" }));
    let file = home.join(if url.ends_with(".zip") { "node.zip" } else { "node.tar.gz" });
    fetch_file(&url, &file, &sha, channel)?;
    send(channel, serde_json::json!({ "phase": "extract" }));
    let staging = home.join("node-staging");
    unpack(&file, &staging)?;
    let marker = if cfg!(windows) { "node.exe" } else { "include" };
    let source = find_dir_with(&staging, marker, 2).filter(|d| cfg!(windows) || d.join("bin").join("node").is_file()).ok_or("The download did not contain Node.js")?;
    let _ = fs::remove_dir_all(home.join("node"));
    fs::rename(&source, home.join("node")).map_err(|e| e.to_string())?;
    let _ = fs::remove_dir_all(&staging);
    let _ = fs::remove_file(&file);
    own_node().ok_or_else(|| "Node.js could not be set up".to_string())
}

fn java_major(java: &Path) -> u32 {
    let out = command(java).arg("-version").stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped()).output().ok();
    let text = out.map(|o| String::from_utf8_lossy(&o.stderr).to_string()).unwrap_or_default();
    text.split('"').nth(1).and_then(|v| v.split(['.', '-', '+']).next()).and_then(|v| v.parse().ok()).unwrap_or(0)
}

fn own_jre() -> Option<PathBuf> {
    let java = home().ok()?.join("jre").join("bin").join(exe("java"));
    java.is_file().then_some(java)
}

fn java_ready(min: u32) -> Option<PathBuf> {
    own_jre().filter(|j| java_major(j) >= min).or_else(|| crate::lsp::find("java").filter(|j| java_major(j) >= min))
}

fn install_jre(channel: &Channel<String>) -> Result<PathBuf, String> {
    let home = home()?;
    send(channel, serde_json::json!({ "phase": "runtime" }));
    let (url, sha) = match test_base() {
        Some(base) => (format!("{base}/jre-test.tar.gz"), String::new()),
        None => {
            let os = if cfg!(windows) { "windows" } else { "linux" };
            let arch = if cfg!(target_arch = "aarch64") { "aarch64" } else { "x64" };
            let list = github_json(&format!("https://api.adoptium.net/v3/assets/latest/21/hotspot?os={os}&architecture={arch}&image_type=jre&vendor=eclipse"))?;
            let pkg = &list.as_array().and_then(|a| a.first()).ok_or("Could not find a Java 21 runtime to download")?["binary"]["package"];
            let link = pkg["link"].as_str().unwrap_or_default().to_string();
            if !link.starts_with("https://github.com/adoptium/") {
                return Err("The Java download link looks wrong".into());
            }
            (link, pkg["checksum"].as_str().unwrap_or_default().to_lowercase())
        }
    };
    let file = home.join(if url.ends_with(".zip") { "jre.zip" } else { "jre.tar.gz" });
    fetch_file(&url, &file, &sha, channel)?;
    send(channel, serde_json::json!({ "phase": "extract" }));
    let staging = home.join("jre-staging");
    unpack(&file, &staging)?;
    let _ = fs::remove_file(&file);
    let root = find_dir_with(&staging, "release", 2).ok_or("The download did not contain Java")?;
    let _ = fs::remove_dir_all(home.join("jre"));
    fs::rename(&root, home.join("jre")).map_err(|e| e.to_string())?;
    let _ = fs::remove_dir_all(&staging);
    let java = own_jre().ok_or("Java could not be set up")?;
    make_runnable(&java);
    Ok(java)
}

fn text_of(url: &str) -> Result<String, String> {
    let out = command("curl").args(["-fsSL", "--max-time", "30", "-H", "user-agent: Cooper-Studio", url]).stdin(Stdio::null()).stderr(Stdio::null()).output().map_err(|e| format!("curl could not start: {e}"))?;
    if !out.status.success() {
        return Err("Could not reach the download site".into());
    }
    Ok(String::from_utf8_lossy(&out.stdout).to_string())
}

fn jdtls_release() -> Result<(String, String, String), String> {
    if let Some(base) = test_base() {
        return Ok((format!("{base}/jdtls-test.tar.gz"), String::new(), "test".into()));
    }
    let root = "https://download.eclipse.org/jdtls/milestones/";
    let page = text_of(root)?;
    let version = page.split("/jdtls/milestones/").skip(1)
        .filter_map(|p| p.split('\'').next())
        .filter(|v| !v.is_empty() && v.chars().all(|c| c.is_ascii_digit() || c == '.'))
        .max_by_key(|v| version_key(v))
        .ok_or("Could not find the latest jdtls release")?
        .to_string();
    let listing = text_of(&format!("{root}{version}/"))?;
    let prefix = format!("jdt-language-server-{version}-");
    let name = listing.split(&prefix).skip(1)
        .filter_map(|p| p.split(".tar.gz").next().filter(|stamp| !stamp.is_empty() && stamp.chars().all(|c| c.is_ascii_digit())))
        .max()
        .map(|stamp| format!("{prefix}{stamp}.tar.gz"))
        .ok_or("Could not find the jdtls download")?;
    let url = format!("{root}{version}/{name}");
    let sha = text_of(&format!("{url}.sha256")).ok().and_then(|t| t.split_whitespace().next().map(|s| s.to_lowercase())).unwrap_or_default();
    Ok((url, sha, version))
}

fn kotlin_release() -> Result<(String, String, String, String), String> {
    if let Some(base) = test_base() {
        let name = if cfg!(windows) { "kotlin-test.zip" } else { "kotlin-test.tar.gz" };
        return Ok((format!("{base}/{name}"), name.to_string(), String::new(), "test".into()));
    }
    let bodies: Vec<String> = match github_json("https://api.github.com/repos/Kotlin/kotlin-lsp/releases?per_page=10") {
        Ok(list) => list.as_array().into_iter().flatten()
            .filter(|r| r["draft"].as_bool() != Some(true) && r["prerelease"].as_bool() != Some(true))
            .map(|r| r["body"].as_str().unwrap_or_default().to_string())
            .collect(),
        Err(_) => {
            let out = command("curl").args(["-sS", "-o", if cfg!(windows) { "NUL" } else { "/dev/null" }, "--max-time", "30", "-w", "%{redirect_url}", "https://github.com/Kotlin/kotlin-lsp/releases/latest"]).stdin(Stdio::null()).stderr(Stdio::null()).output().map_err(|e| e.to_string())?;
            let page = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if page.is_empty() {
                return Err("Could not reach GitHub".into());
            }
            vec![text_of(&page)?]
        }
    };
    let host = "https://download.jetbrains.com/language-server/kotlin-server/";
    for body in &bodies {
        for part in body.split(host).skip(1) {
            let rest: String = part.chars().take_while(|c| !c.is_whitespace() && *c != ')' && *c != '"' && *c != '<' && *c != '\'').collect();
            let Some((version, name)) = rest.split_once('/') else { continue };
            let want = if cfg!(windows) {
                format!("kotlin-server-{version}.win.zip")
            } else if cfg!(target_arch = "aarch64") {
                format!("kotlin-server-{version}-aarch64.tar.gz")
            } else {
                format!("kotlin-server-{version}.tar.gz")
            };
            if name == want {
                let url = format!("{host}{version}/{name}");
                let sha = text_of(&format!("{url}.sha256")).ok().and_then(|t| t.split_whitespace().next().map(|s| s.to_lowercase())).unwrap_or_default();
                return Ok((url, name.to_string(), sha, version.to_string()));
            }
        }
    }
    Err("No Kotlin server build for this computer was found".into())
}

fn test_latest(id: &str) -> Option<String> {
    let base = test_base()?;
    let text = text_of(&format!("{base}/latest.json")).ok()?;
    let map: HashMap<String, String> = serde_json::from_str(&text).ok()?;
    map.get(id).cloned()
}

fn latest(s: &Spec) -> Result<String, String> {
    if test_base().is_some() {
        return test_latest(s.id).ok_or_else(|| "No test version".into());
    }
    match &s.kind {
        Kind::Github { repo, asset, test, .. } => latest_asset(repo, *asset, test).map(|r| r.3).or_else(|e| match vsx_backup(s) {
            Some((namespace, name, _)) => openvsx_release(namespace, name, Some(vsx_platform())).map(|r| r.2).map_err(|_| e),
            None => Err(e),
        }),
        Kind::Npm { package, .. } => {
            let j: serde_json::Value = serde_json::from_str(&text_of(&format!("https://registry.npmjs.org/{}/latest", package.replace('/', "%2F")))?).map_err(|_| "npm sent an unexpected answer".to_string())?;
            j["version"].as_str().map(String::from).ok_or_else(|| "npm sent no version".into())
        }
        Kind::Go { module, .. } => {
            let j = github_json(&format!("https://proxy.golang.org/{module}/@latest"))?;
            j["Version"].as_str().map(String::from).ok_or_else(|| "The Go proxy sent no version".into())
        }
        Kind::Dotnet { tool } => {
            let j = github_json(&format!("https://api.nuget.org/v3-flatcontainer/{}/index.json", tool.to_lowercase()))?;
            j["versions"].as_array().into_iter().flatten().filter_map(|v| v.as_str()).filter(|v| !v.contains('-')).last().map(String::from).ok_or_else(|| "NuGet sent no version".into())
        }
        Kind::Gem { gem, .. } => {
            let j = github_json(&format!("https://rubygems.org/api/v1/versions/{gem}/latest.json"))?;
            j["version"].as_str().map(String::from).ok_or_else(|| "RubyGems sent no version".into())
        }
        Kind::Jdtls => jdtls_release().map(|r| r.2),
        Kind::Kotlin => kotlin_release().map(|r| r.3),
        Kind::Hashicorp { product } => hashicorp_release(product).map(|r| r.3),
        Kind::Maven { group, artifact } => maven_release(group, artifact),
        Kind::Wheel { package, .. } => wheel_release(package).map(|r| r.2),
        Kind::Dart => dart_release().map(|r| r.2),
        Kind::Flutter => flutter_release().map(|r| r.2),
        Kind::Pses => latest_asset("PowerShell/PowerShellEditorServices", pses_asset, "pses-test.zip").map(|r| r.3),
        Kind::Ktlint => latest_asset("ktlint/ktlint", ktlint_asset, "ktlint-test").map(|r| r.3),
        Kind::OpenVsx { namespace, name, .. } => openvsx_release(namespace, name, None).map(|r| r.2),
    }
}

#[derive(Serialize)]
pub struct Latest {
    id: String,
    installed: String,
    latest: String,
    error: String,
}

#[tauri::command]
pub async fn tools_latest(ids: Vec<String>) -> Vec<Latest> {
    tauri::async_runtime::spawn_blocking(move || {
        let m = manifest();
        std::thread::scope(|scope| {
            let jobs: Vec<_> = ids
                .iter()
                .filter_map(|id| spec(id).ok())
                .map(|s| {
                    let installed = m.get(s.cmd).map(|l| l.version.clone()).unwrap_or_default();
                    (s, installed, scope.spawn(move || latest(s)))
                })
                .collect();
            jobs.into_iter()
                .map(|(s, installed, job)| {
                    let r = job.join().unwrap_or_else(|_| Err("lookup failed".into()));
                    Latest { id: s.id.to_string(), installed, latest: r.clone().unwrap_or_default(), error: r.err().unwrap_or_default() }
                })
                .collect()
        })
    })
    .await
    .unwrap_or_default()
}

fn maven_base(group: &str, artifact: &str) -> String {
    format!("https://repo1.maven.org/maven2/{}/{artifact}", group.replace('.', "/"))
}

fn maven_release(group: &str, artifact: &str) -> Result<String, String> {
    let xml = text_of(&format!("{}/maven-metadata.xml", maven_base(group, artifact)))?;
    xml.split("<release>").nth(1).and_then(|r| r.split('<').next()).map(|v| v.trim().to_string()).filter(|v| !v.is_empty()).ok_or_else(|| "Maven Central sent no version".into())
}

fn openvsx_release(namespace: &str, name: &str, platform: Option<&str>) -> Result<(String, String, String), String> {
    let at = platform.map(|p| format!("{p}/")).unwrap_or_default();
    let j: serde_json::Value = serde_json::from_str(&text_of(&format!("https://open-vsx.org/api/{namespace}/{name}/{at}latest"))?).map_err(|_| "Open VSX sent an unexpected answer".to_string())?;
    let url = j["files"]["download"].as_str().unwrap_or_default().to_string();
    if !url.starts_with("https://open-vsx.org/") {
        return Err("Open VSX sent no download".into());
    }
    let sha = j["files"]["sha256"].as_str().and_then(|u| text_of(u).ok()).and_then(|t| t.split_whitespace().next().map(|s| s.to_lowercase())).filter(|s| s.len() == 64).unwrap_or_default();
    Ok((url, sha, j["version"].as_str().unwrap_or_default().to_string()))
}

pub fn workspace_for(root: &str) -> Option<PathBuf> {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in root.as_bytes() {
        h = (h ^ *b as u64).wrapping_mul(0x100000001b3);
    }
    let name = Path::new(root).file_name().map(|n| n.to_string_lossy().chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').collect::<String>()).unwrap_or_default();
    let dir = home().ok()?.join("workspaces").join(format!("{name}-{h:016x}"));
    fs::create_dir_all(&dir).ok()?;
    Some(dir)
}

fn nest_wasm(modules: &Path, parent: &str, child: &str) -> Result<(), String> {
    let from = modules.join(child).join("dist");
    let to = modules.join(parent).join("node_modules").join(child).join("dist");
    if to.is_dir() || !from.is_dir() {
        return Ok(());
    }
    fs::create_dir_all(&to).map_err(|e| e.to_string())?;
    for entry in fs::read_dir(&from).map_err(|e| e.to_string())?.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) == Some("wasm") {
            fs::copy(&path, to.join(entry.file_name())).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

fn npm_bin(prefix: &Path, package: &str, bin: &str) -> Option<PathBuf> {
    let dir = prefix.join("node_modules").join(package);
    let pkg: serde_json::Value = serde_json::from_str(&fs::read_to_string(dir.join("package.json")).ok()?).ok()?;
    let rel = match &pkg["bin"] {
        serde_json::Value::String(s) => s.clone(),
        serde_json::Value::Object(m) => m.get(bin).and_then(|v| v.as_str()).map(String::from)?,
        _ => return None,
    };
    let path = dir.join(rel);
    path.is_file().then_some(path)
}

fn npm_version(prefix: &Path, package: &str) -> String {
    fs::read_to_string(prefix.join("node_modules").join(package).join("package.json")).ok()
        .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok())
        .and_then(|v| v["version"].as_str().map(String::from))
        .unwrap_or_default()
}

fn install(s: &Spec, channel: &Channel<String>) -> Result<Vec<(String, Launch)>, String> {
    let home = home()?;
    fs::create_dir_all(&home).map_err(|e| e.to_string())?;
    match &s.kind {
        Kind::Github { repo, asset, test, bin } => {
            if let Some(t) = toolchain(s).filter(|t| crate::lsp::find(t).is_none()) {
                return Err(format!("{} needs {t}; install it first", s.id));
            }
            send(channel, serde_json::json!({ "phase": "find" }));
            let mut last = match github_candidates(repo, *asset, bin, test) {
                Ok(hits) => {
                    let mut last = String::new();
                    for hit in hits.iter().take(3) {
                        match install_github_hit(s, &home, hit, bin, channel) {
                            Ok(v) => return Ok(v),
                            Err(e) if CANCEL.load(Ordering::SeqCst) || e.to_lowercase().contains("cancel") => return Err(e),
                            Err(e) => last = e,
                        }
                    }
                    last
                }
                Err(e) => e,
            };
            if vsx_backup(s).is_some() {
                match install_from_vsx(s, &home, channel) {
                    Ok(v) => return Ok(v),
                    Err(e) if CANCEL.load(Ordering::SeqCst) => return Err(e),
                    Err(e) => last = format!("{last}; Open VSX: {e}"),
                }
            }
            Err(last)
        }
        Kind::Npm { package, bin, extra } => {
            let (node, cli) = match node_ready() {
                Some(n) => n,
                None => install_node(channel)?,
            };
            send(channel, serde_json::json!({ "phase": "install" }));
            let prefix = home.join("npm");
            fs::create_dir_all(&prefix).map_err(|e| e.to_string())?;
            if !prefix.join("package.json").is_file() {
                let _ = fs::write(prefix.join("package.json"), "{\"private\":true}\n");
            }
            let spec_of = |p: &str| match test_base() {
                Some(base) => format!("{base}/{}.tgz", p.trim_start_matches('@').replace('/', "-")),
                None => format!("{p}@latest"),
            };
            let mut specs = vec![spec_of(package)];
            specs.extend(extra.iter().map(|(p, _)| spec_of(p)));
            specs.dedup();
            let mut cmd = command(&node);
            cmd.arg(&cli).args(["install", "--prefix"]).arg(&prefix).args(["--no-audit", "--no-fund", "--omit=dev", "--loglevel=error"]).args(&specs);
            run(cmd, "npm")?;
            if *package == "@cucumber/language-server" {
                nest_wasm(&prefix.join("node_modules"), "@cucumber/language-server", "@cucumber/language-service")?;
            }
            let launch_of =|p: &str, b: &str| -> Result<Launch, String> {
                let js = npm_bin(&prefix, p, b).ok_or_else(|| format!("npm did not install {b}"))?;
                let mut extra = HashMap::new();
                extra.insert("modules".to_string(), prefix.join("node_modules").to_string_lossy().to_string());
                Ok(Launch { command: node.to_string_lossy().into(), args: vec![js.to_string_lossy().into()], version: npm_version(&prefix, p), extra, ..Default::default() })
            };
            let mut out = vec![(s.cmd.to_string(), launch_of(package, bin)?)];
            for (p, b) in extra.iter().filter(|(_, b)| !b.is_empty()) {
                out.push((b.to_string(), launch_of(p, b)?));
            }
            Ok(out)
        }
        Kind::Go { package, .. } => {
            let go = crate::lsp::find("go").ok_or("Go is not installed")?;
            send(channel, serde_json::json!({ "phase": "find" }));
            let version = latest(s).unwrap_or_else(|_| "latest".into());
            send(channel, serde_json::json!({ "phase": "install" }));
            let bin = home.join(s.id);
            fs::create_dir_all(&bin).map_err(|e| e.to_string())?;
            let mut cmd = command(&go);
            cmd.args(["install", &format!("{package}@{version}")]).env("GOBIN", &bin);
            run(cmd, "go install")?;
            let path = bin.join(exe(s.cmd));
            if !path.is_file() {
                return Err(format!("go install did not build {}", s.cmd));
            }
            Ok(vec![(s.cmd.to_string(), Launch { command: path.to_string_lossy().into(), version, ..Default::default() })])
        }
        Kind::Dotnet { tool } => {
            let dotnet = crate::lsp::find("dotnet").ok_or(".NET is not installed")?;
            send(channel, serde_json::json!({ "phase": "find" }));
            let version = latest(s).unwrap_or_else(|_| "latest".into());
            send(channel, serde_json::json!({ "phase": "install" }));
            let bin = home.join(s.id);
            let _ = fs::remove_dir_all(&bin);
            fs::create_dir_all(&bin).map_err(|e| e.to_string())?;
            let mut cmd = command(&dotnet);
            cmd.args(["tool", "install", tool, "--tool-path"]).arg(&bin);
            if version != "latest" {
                cmd.args(["--version", &version]);
            }
            run(cmd, "dotnet tool install")?;
            let path = bin.join(exe(s.cmd));
            if !path.is_file() {
                return Err(format!("dotnet did not install {}", s.cmd));
            }
            Ok(vec![(s.cmd.to_string(), Launch { command: path.to_string_lossy().into(), version, ..Default::default() })])
        }
        Kind::Gem { gem, bin } => {
            let ruby = crate::lsp::find("ruby").ok_or("Ruby is not installed")?;
            let gem_cmd = crate::lsp::find("gem").ok_or("RubyGems (the gem command) is missing")?;
            send(channel, serde_json::json!({ "phase": "install" }));
            let dir = home.join(s.id);
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
            let source = match test_base() {
                Some(base) => format!("{base}/{gem}.gem"),
                None => gem.to_string(),
            };
            let mut cmd = command(&gem_cmd);
            cmd.args(["install", &source, "--no-document", "--install-dir"]).arg(&dir).arg("--bindir").arg(dir.join("bin"));
            run(cmd, "gem install")?;
            let script = dir.join("bin").join(bin);
            if !script.is_file() {
                return Err(format!("gem did not install {bin}"));
            }
            let base = command(&gem_cmd).args(["env", "gempath"]).stdin(Stdio::null()).stderr(Stdio::null()).output().ok()
                .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string()).unwrap_or_default();
            let sep = if cfg!(windows) { ";" } else { ":" };
            let mut env = HashMap::new();
            env.insert("GEM_PATH".to_string(), if base.is_empty() { dir.to_string_lossy().to_string() } else { format!("{}{sep}{base}", dir.to_string_lossy()) });
            let version = fs::read_dir(dir.join("gems")).ok().and_then(|d| d.flatten().map(|e| e.file_name().to_string_lossy().to_string()).find(|n| n.starts_with(&format!("{gem}-"))))
                .map(|n| n.trim_start_matches(&format!("{gem}-")).to_string()).unwrap_or_default();
            Ok(vec![(s.cmd.to_string(), Launch { command: ruby.to_string_lossy().into(), args: vec![script.to_string_lossy().into()], version, env, ..Default::default() })])
        }
        Kind::Jdtls => {
            let java = match java_ready(21) {
                Some(j) => j,
                None => install_jre(channel)?,
            };
            send(channel, serde_json::json!({ "phase": "find" }));
            let (url, sha, version) = jdtls_release()?;
            let file = home.join("jdtls.tar.gz");
            fetch_file(&url, &file, &sha, channel)?;
            send(channel, serde_json::json!({ "phase": "extract" }));
            let target = home.join(s.id);
            unpack(&file, &target)?;
            let _ = fs::remove_file(&file);
            let launcher = fs::read_dir(target.join("plugins")).map_err(|_| "The download did not contain jdtls".to_string())?.flatten()
                .map(|e| e.path())
                .find(|p| p.file_name().map(|n| { let n = n.to_string_lossy(); n.starts_with("org.eclipse.equinox.launcher_") && n.ends_with(".jar") }).unwrap_or(false))
                .ok_or("The download did not contain the jdtls launcher")?;
            let config = target.join(if cfg!(windows) { "config_win" } else if cfg!(target_arch = "aarch64") { "config_linux_arm" } else { "config_linux" });
            let args = vec![
                "-Declipse.application=org.eclipse.jdt.ls.core.id1".to_string(),
                "-Dosgi.bundles.defaultStartLevel=4".into(),
                "-Declipse.product=org.eclipse.jdt.ls.core.product".into(),
                "-Dosgi.checkConfiguration=true".into(),
                format!("-Dosgi.sharedConfiguration.area={}", config.to_string_lossy()),
                "-Dosgi.sharedConfiguration.area.readOnly=true".into(),
                "-Dosgi.configuration.cascaded=true".into(),
                "-Xms256m".into(),
                "--add-modules=ALL-SYSTEM".into(),
                "--add-opens".into(),
                "java.base/java.util=ALL-UNNAMED".into(),
                "--add-opens".into(),
                "java.base/java.lang=ALL-UNNAMED".into(),
                "-jar".into(),
                launcher.to_string_lossy().into(),
                "-configuration".into(),
                "{workspace}/config".into(),
                "-data".into(),
                "{workspace}/data".into(),
            ];
            Ok(vec![(s.cmd.to_string(), Launch { command: java.to_string_lossy().into(), args, version, ..Default::default() })])
        }
        Kind::Maven { group, artifact } => {
            send(channel, serde_json::json!({ "phase": "find" }));
            let (url, sha, version) = match test_base() {
                Some(base) => (format!("{base}/{}-test.jar", s.id), String::new(), test_latest(s.id).unwrap_or_else(|| "test".into())),
                None => {
                    let v = maven_release(group, artifact)?;
                    let url = format!("{}/{v}/{artifact}-{v}.jar", maven_base(group, artifact));
                    let sha = text_of(&format!("{url}.sha1")).ok().and_then(|t| t.split_whitespace().next().map(|h| format!("sha1:{}", h.to_lowercase()))).unwrap_or_default();
                    (url, sha, v)
                }
            };
            let dir = home.join(s.id);
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
            let jar = dir.join(format!("{artifact}.jar"));
            fetch_file(&url, &jar, &sha, channel)?;
            let mut extra = HashMap::new();
            extra.insert("jar".to_string(), jar.to_string_lossy().to_string());
            Ok(vec![(s.cmd.to_string(), Launch { command: jar.to_string_lossy().into(), version, extra, ..Default::default() })])
        }
        Kind::OpenVsx { namespace, name, script } => {
            send(channel, serde_json::json!({ "phase": "find" }));
            let (url, sha, version) = match test_base() {
                Some(base) => (format!("{base}/{}-test.vsix", s.id), String::new(), test_latest(s.id).unwrap_or_else(|| "test".into())),
                None => openvsx_release(namespace, name, None)?,
            };
            let (node, _) = match node_ready() {
                Some(n) => n,
                None => install_node(channel)?,
            };
            let file = home.join(format!("{}.vsix", s.id));
            fetch_file(&url, &file, &sha, channel)?;
            send(channel, serde_json::json!({ "phase": "extract" }));
            let target = home.join(s.id);
            extract(&file, &target)?;
            let _ = fs::remove_file(&file);
            let js = target.join("extension").join(script);
            if !js.is_file() {
                return Err(format!("The download did not contain {script}"));
            }
            Ok(vec![(s.cmd.to_string(), Launch { command: node.to_string_lossy().into(), args: vec![js.to_string_lossy().into()], version, ..Default::default() })])
        }
        Kind::Wheel { package, bin } => {
            send(channel, serde_json::json!({ "phase": "find" }));
            let (url, sha, version) = match test_base() {
                Some(base) => (format!("{base}/{}-test.whl", s.id), String::new(), test_latest(s.id).unwrap_or_else(|| "test".into())),
                None => wheel_release(package)?,
            };
            let file = home.join(format!("{}.zip", s.id));
            fetch_file(&url, &file, &sha, channel)?;
            send(channel, serde_json::json!({ "phase": "extract" }));
            let target = home.join(s.id);
            extract(&file, &target)?;
            let _ = fs::remove_file(&file);
            let dir = find_dir_with(&target, &exe(bin), 6).ok_or_else(|| format!("The download did not contain {bin}"))?;
            let path = dir.join(exe(bin));
            make_runnable(&path);
            Ok(vec![(s.cmd.to_string(), Launch { command: path.to_string_lossy().into(), version, ..Default::default() })])
        }
        Kind::Ktlint => {
            let java = match java_ready(11) {
                Some(j) => j,
                None => install_jre(channel)?,
            };
            send(channel, serde_json::json!({ "phase": "find" }));
            let (url, _, sha, tag) = latest_asset("ktlint/ktlint", ktlint_asset, "ktlint-test")?;
            let tag = if test_base().is_some() { test_latest(s.id).unwrap_or(tag) } else { tag };
            let dir = home.join(s.id);
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
            let jar = dir.join("ktlint.jar");
            fetch_file(&url, &jar, &sha, channel)?;
            Ok(vec![(s.cmd.to_string(), Launch { command: java.to_string_lossy().into(), args: vec!["-jar".into(), jar.to_string_lossy().into()], version: tag, ..Default::default() })])
        }
        Kind::Dart => {
            send(channel, serde_json::json!({ "phase": "find" }));
            let (url, sha, version) = match test_base() {
                Some(base) => (format!("{base}/dart-test.zip"), String::new(), test_latest(s.id).unwrap_or_else(|| "test".into())),
                None => dart_release()?,
            };
            if let Some(free) = crate::fetch::free_bytes(&home) {
                if free < 1_000_000_000 {
                    return Err("Not enough free disk space for the Dart SDK (it needs about 1 GB)".into());
                }
            }
            let file = home.join("dart.zip");
            fetch_file(&url, &file, &sha, channel)?;
            send(channel, serde_json::json!({ "phase": "extract" }));
            let staging = home.join("dart-staging");
            extract(&file, &staging)?;
            let _ = fs::remove_file(&file);
            let sdk = find_dir_with(&staging, "version", 2).filter(|d| d.join("bin").join(exe("dart")).is_file()).ok_or("The download did not contain the Dart SDK")?;
            let target = home.join(s.id);
            let _ = fs::remove_dir_all(&target);
            fs::rename(&sdk, &target).map_err(|e| e.to_string())?;
            let _ = fs::remove_dir_all(&staging);
            let dart = target.join("bin").join(exe("dart"));
            make_runnable(&dart);
            if let Ok(entries) = fs::read_dir(target.join("bin").join("utils")) {
                for e in entries.flatten() {
                    make_runnable(&e.path());
                }
            }
            Ok(vec![(s.cmd.to_string(), Launch { command: dart.to_string_lossy().into(), version, ..Default::default() })])
        }
        Kind::Pses => {
            let shell = toolchain(s).and_then(crate::lsp::find).ok_or("PowerShell is needed; install PowerShell 7 (pwsh) first")?;
            send(channel, serde_json::json!({ "phase": "find" }));
            let (url, name, sha, tag) = latest_asset("PowerShell/PowerShellEditorServices", pses_asset, "pses-test.zip")?;
            let tag = if test_base().is_some() { test_latest(s.id).unwrap_or(tag) } else { tag };
            let file = home.join(&name);
            fetch_file(&url, &file, &sha, channel)?;
            send(channel, serde_json::json!({ "phase": "extract" }));
            let target = home.join(s.id);
            let _ = fs::remove_dir_all(&target);
            extract(&file, &target)?;
            let _ = fs::remove_file(&file);
            let start = find_dir_with(&target, "Start-EditorServices.ps1", 4).map(|d| d.join("Start-EditorServices.ps1")).ok_or("The download did not contain PowerShell Editor Services")?;
            let modules = start.parent().and_then(|p| p.parent()).unwrap_or(&target).to_path_buf();
            let logs = target.join("logs");
            let _ = fs::create_dir_all(&logs);
            let quote = |p: &Path| p.to_string_lossy().replace('\'', "''");
            let script = format!(
                "& '{}' -HostName 'Cooper Studio' -HostProfileId 'Cooper.Studio' -HostVersion '1.0.0' -BundledModulesPath '{}' -LogPath '{}' -SessionDetailsPath '{}' -FeatureFlags @() -AdditionalModules @() -LogLevel 'Warning' -Stdio",
                quote(&start), quote(&modules), quote(&logs), quote(&target.join("session.json"))
            );
            let args = vec!["-NoLogo".into(), "-NoProfile".into(), "-NonInteractive".into(), "-Command".into(), script];
            Ok(vec![(s.cmd.to_string(), Launch { command: shell.to_string_lossy().into(), args, version: tag, ..Default::default() })])
        }
        Kind::Flutter => {
            if let Some(t) = toolchain(s).filter(|t| crate::lsp::find(t).is_none()) {
                return Err(format!("Flutter needs {t}; install it first"));
            }
            send(channel, serde_json::json!({ "phase": "find" }));
            let (url, sha, version) = match test_base() {
                Some(base) => (format!("{base}/flutter-test.tar.xz"), String::new(), test_latest(s.id).unwrap_or_else(|| "test".into())),
                None => flutter_release()?,
            };
            if let Some(free) = crate::fetch::free_bytes(&home) {
                if free < 3_000_000_000 {
                    return Err("Not enough free disk space for Flutter (it needs about 3 GB)".into());
                }
            }
            let file = home.join(if url.ends_with(".zip") { "flutter.zip" } else { "flutter.tar.xz" });
            fetch_file(&url, &file, &sha, channel)?;
            send(channel, serde_json::json!({ "phase": "extract" }));
            let staging = home.join("flutter-staging");
            let _ = fs::remove_dir_all(&staging);
            extract(&file, &staging)?;
            let _ = fs::remove_file(&file);
            let launcher = if cfg!(windows) { "flutter.bat" } else { "flutter" };
            let sdk = [staging.join("flutter"), staging.clone()].into_iter().find(|d| d.join("bin").join(launcher).is_file()).ok_or("The download did not contain Flutter")?;
            let target = home.join(s.id);
            let _ = fs::remove_dir_all(&target);
            fs::rename(&sdk, &target).map_err(|e| e.to_string())?;
            let _ = fs::remove_dir_all(&staging);
            for dir in [target.join("bin"), target.join("bin").join("internal")] {
                if let Ok(entries) = fs::read_dir(dir) {
                    for e in entries.flatten() {
                        make_runnable(&e.path());
                    }
                }
            }
            let flutter = target.join("bin").join(launcher);
            Ok(vec![(s.cmd.to_string(), Launch { command: flutter.to_string_lossy().into(), version, ..Default::default() })])
        }
        Kind::Kotlin => {
            send(channel, serde_json::json!({ "phase": "find" }));
            let (url, name, sha, version) = kotlin_release()?;
            let file = home.join(&name);
            fetch_file(&url, &file, &sha, channel)?;
            send(channel, serde_json::json!({ "phase": "extract" }));
            let staging = home.join("kotlin-staging");
            extract(&file, &staging)?;
            let _ = fs::remove_file(&file);
            let target = home.join(s.id);
            let _ = fs::remove_dir_all(&target);
            fs::rename(&staging, &target).map_err(|e| e.to_string())?;
            let names: Vec<String> = if cfg!(windows) {
                vec!["intellij-server.exe".into(), "intellij-server.cmd".into(), "intellij-server.bat".into(), "kotlin-lsp.cmd".into()]
            } else {
                vec!["intellij-server".into(), "kotlin-lsp.sh".into()]
            };
            let path = names.iter().find_map(|n| find_dir_with(&target, n, 3).map(|d| d.join(n))).ok_or("The download did not contain the Kotlin server")?;
            make_runnable(&path);
            Ok(vec![(s.cmd.to_string(), Launch { command: path.to_string_lossy().into(), version, ..Default::default() })])
        }
        Kind::Hashicorp { product } => {
            send(channel, serde_json::json!({ "phase": "find" }));
            let (url, name, sha, version) = hashicorp_release(product)?;
            let file = home.join(&name);
            fetch_file(&url, &file, &sha, channel)?;
            send(channel, serde_json::json!({ "phase": "extract" }));
            let staging = home.join(format!("{}-staging", s.id));
            extract(&file, &staging)?;
            let _ = fs::remove_file(&file);
            let target = home.join(s.id);
            let _ = fs::remove_dir_all(&target);
            fs::rename(&staging, &target).map_err(|e| e.to_string())?;
            let runnable = exe(product);
            let path = find_dir_with(&target, &runnable, 2).map(|d| d.join(&runnable)).ok_or_else(|| format!("The download did not contain {product}"))?;
            make_runnable(&path);
            Ok(vec![(s.cmd.to_string(), Launch { command: path.to_string_lossy().into(), version, ..Default::default() })])
        }
    }
}

#[tauri::command]
pub async fn tool_install(id: String, channel: Channel<String>) -> Result<String, String> {
    let s = spec(&id)?;
    tauri::async_runtime::spawn_blocking(move || {
        guarded(&INSTALLING, &CANCEL, "Add-ons", || {
            let launches = install(s, &channel)?;
            let version = launches.first().map(|(_, l)| l.version.clone()).unwrap_or_default();
            let mut m = manifest();
            for (cmd, l) in launches {
                m.insert(cmd, l);
            }
            save_manifest(&m)?;
            send(&channel, serde_json::json!({ "phase": "done" }));
            Ok(version)
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn tool_cancel() {
    CANCEL.store(true, Ordering::SeqCst);
}

#[tauri::command]
pub fn tool_remove(id: String) -> Result<(), String> {
    if INSTALLING.load(Ordering::SeqCst) {
        return Err("Wait until the download has finished or cancel it".into());
    }
    let s = spec(&id)?;
    let home = home()?;
    let mut m = manifest();
    let others: Vec<&Spec> = SPECS.iter().filter(|o| o.id != s.id && m.contains_key(o.cmd)).collect();
    let shared_cmd = |c: &str| others.iter().any(|o| o.cmd == c || matches!(&o.kind, Kind::Npm { extra, .. } if extra.iter().any(|(_, b)| *b == c)));
    let shared_pkg = |p: &str| others.iter().any(|o| matches!(&o.kind, Kind::Npm { package, extra, .. } if *package == p || extra.iter().any(|(q, _)| *q == p)));
    if !shared_cmd(s.cmd) {
        m.remove(s.cmd);
    }
    if let Kind::Npm { extra, .. } = &s.kind {
        for (_, b) in extra.iter() {
            if !shared_cmd(b) {
                m.remove(*b);
            }
        }
    }
    save_manifest(&m)?;
    match &s.kind {
        Kind::Npm { package, extra, .. } => {
            for p in std::iter::once(*package).chain(extra.iter().map(|(p, _)| *p)) {
                if !shared_pkg(p) {
                    let _ = fs::remove_dir_all(home.join("npm").join("node_modules").join(p));
                }
            }
            let npm_left = SPECS.iter().any(|o| matches!(o.kind, Kind::Npm { .. }) && m.contains_key(o.cmd));
            if !npm_left {
                let _ = fs::remove_dir_all(home.join("npm"));
                let _ = fs::remove_dir_all(home.join("node"));
            }
        }
        _ => {
            let dir = home.join(s.id);
            if dir.exists() {
                fs::remove_dir_all(&dir).map_err(|e| format!("Could not remove {}: {e}", s.id))?;
            }
            if matches!(s.kind, Kind::Jdtls) && !manifest().contains_key("ktlint") || matches!(s.kind, Kind::Ktlint) && !manifest().contains_key("jdtls") {
                let _ = fs::remove_dir_all(home.join("jre"));
                let _ = fs::remove_dir_all(home.join("workspaces"));
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn none(_: &str) -> bool {
        false
    }

    fn pick(names: &[&str], bin: &str) -> Option<String> {
        let assets: Vec<Asset> = names.iter().map(|n| (n.to_string(), format!("https://x/{n}"), String::new())).collect();
        rank(&assets, "v1", none, bin).into_iter().next().map(|h| h.1)
    }

    #[test]
    #[cfg(all(target_os = "linux", target_arch = "x86_64"))]
    fn guessing_finds_the_linux_build_when_the_name_rule_misses() {
        assert_eq!(pick(&["wgsl-analyzer-aarch64-unknown-linux-gnu.gz", "wgsl-analyzer-arm-unknown-linux-gnueabihf.gz", "wgsl-analyzer-linux-x64.vsix", "wgsl-analyzer-x86_64-unknown-linux-gnu.gz", "wgsl-analyzer-x86_64-unknown-linux-musl.gz", "wgsl-analyzer-x86_64-pc-windows-msvc.zip", "wgsl-analyzer-x86_64-apple-darwin.gz"], "wgsl-analyzer").as_deref(), Some("wgsl-analyzer-x86_64-unknown-linux-gnu.gz"));
        assert_eq!(pick(&["mesonlint-x86_64-unknown-linux-musl.zip", "mesonlsp-aarch64-apple-darwin.zip", "mesonlsp-aarch64-unknown-linux-musl.zip", "mesonlsp-x86_64-apple-darwin.zip", "mesonlsp-x86_64-pc-windows-gnu.zip", "mesonlsp-x86_64-unknown-linux-musl.zip"], "mesonlsp").as_deref(), Some("mesonlsp-x86_64-unknown-linux-musl.zip"));
        assert_eq!(pick(&["wat_server-x86_64-alpine.zip", "wat_server-x86_64-linux.zip", "wat_server-x86_64-windows.zip", "wat_server-aarch64-macos.zip"], "wat_server").as_deref(), Some("wat_server-x86_64-linux.zip"));
        assert_eq!(pick(&["nu-0.116.1-x86_64-pc-windows-msvc.msi", "nu-0.116.1-x86_64-pc-windows-msvc.zip", "nu-0.116.1-x86_64-unknown-linux-gnu.tar.gz", "nu-0.116.1-aarch64-unknown-linux-gnu.tar.gz", "nu-0.116.1-x86_64-unknown-linux-musl.tar.gz", "nu-0.116.1-x86_64-unknown-linux-gnu.tar.gz.sha256"], "nu").as_deref(), Some("nu-0.116.1-x86_64-unknown-linux-gnu.tar.gz"));
        assert_eq!(pick(&["cue_v0.17.1_darwin_amd64.tar.gz", "cue_v0.17.1_linux_arm64.tar.gz", "cue_v0.17.1_linux_amd64.tar.gz", "cue_v0.17.1_windows_amd64.zip", "checksums.txt"], "cue").as_deref(), Some("cue_v0.17.1_linux_amd64.tar.gz"));
        assert_eq!(pick(&["elp-linux-x86_64-unknown-linux-gnu-otp-28.5.vsix", "elp-linux-x86_64-unknown-linux-gnu-otp-28.5.tar.gz", "elp-macos-aarch64-apple-darwin-otp-28.5.tar.gz"], "elp").as_deref(), Some("elp-linux-x86_64-unknown-linux-gnu-otp-28.5.tar.gz"));
        assert_eq!(pick(&["helm_ls_darwin_amd64", "helm_ls_linux_amd64", "helm_ls_linux_arm", "helm_ls_windows_amd64.exe"], "helm_ls").as_deref(), Some("helm_ls_linux_amd64"));
        assert_eq!(pick(&["als-2027.0-linux-x64.tar.gz", "als-2027.0-linux-x64-debug.tar.gz", "als-2027.0-win32-x64.tar.gz"], "ada_language_server").as_deref(), Some("als-2027.0-linux-x64.tar.gz"));
        assert_eq!(pick(&["tool-linux.zip", "tool-macos.zip"], "tool").as_deref(), Some("tool-linux.zip"));
        assert_eq!(pick(&["dhall-lsp-server-1.1.4-aarch64-darwin.tar.bz2", "dhall-lsp-server-1.1.4-x86_64-darwin.tar.bz2", "dhall-1.42.2-x86_64-windows.zip"], "dhall-lsp-server"), None);
        assert_eq!(pick(&["tool-x86_64-linux.tar.zst", "tool-x86_64-linux.deb", "tool-x86_64-linux.AppImage"], "tool"), None);
    }

    #[test]
    fn the_name_rule_wins_over_guessing() {
        fn rule(n: &str) -> bool {
            n == "special-build.bin"
        }
        let assets: Vec<Asset> = ["tool-x86_64-unknown-linux-gnu.tar.gz", "tool-x86_64-pc-windows-msvc.zip", "special-build.bin"].iter().map(|n| (n.to_string(), format!("https://x/{n}"), String::new())).collect();
        let hits = rank(&assets, "v2", rule, "tool");
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].1, "special-build.bin");
        assert_eq!(hits[0].3, "v2");
    }

    #[test]
    #[cfg(unix)]
    fn a_program_that_cannot_run_here_is_caught() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("cooper-starts-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let write = |name: &str, body: &[u8]| {
            let p = dir.join(name);
            fs::write(&p, body).unwrap();
            fs::set_permissions(&p, fs::Permissions::from_mode(0o755)).unwrap();
            p
        };
        assert!(starts(&write("good", b"#!/bin/sh\necho 1.0\n")).is_ok());
        assert!(starts(&write("fails", b"#!/bin/sh\nexit 3\n")).is_ok());
        assert!(starts(&write("loader", b"#!/bin/sh\necho 'x: error while loading shared libraries: libfoo.so' >&2\nexit 127\n")).is_err());
        assert!(starts(&write("glibc", b"#!/bin/sh\necho '/lib64/libc.so.6: version `GLIBC_9.99 not found' >&2\nexit 1\n")).is_err());
        assert!(starts(&write("junk", b"\x7fELF\x02\x01junk")).is_err());
        assert!(starts(&write("interp", b"#!/lib/ld-musl-x86_64.so.1\n")).is_err());
        assert!(starts(&write("slow", b"#!/bin/sh\nsleep 30\n")).is_ok());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn elp_build_follows_the_installed_otp() {
        let base = if cfg!(windows) { "elp-windows-x86_64-pc-windows-msvc-otp-" } else if cfg!(target_arch = "aarch64") { "elp-linux-aarch64-unknown-linux-gnu-otp-" } else { "elp-linux-x86_64-unknown-linux-gnu-otp-" };
        assert!(elp_matches(&format!("{base}28.5.tar.gz"), "28"));
        assert!(!elp_matches(&format!("{base}27.3.tar.gz"), "28"));
        assert!(!elp_matches(&format!("{base}28.5.vsix"), "28"));
        assert!(elp_matches(&format!("{base}29.1.tar.gz"), ""));
        assert!(!elp_matches("elp-macos-aarch64-apple-darwin-otp-28.5.tar.gz", "28"));
    }

    #[test]
    fn cucumber_wasm_nested_under_server() {
        let modules = std::env::temp_dir().join(format!("cooper-nest-wasm-{}", std::process::id()));
        let _ = fs::remove_dir_all(&modules);
        let dist = modules.join("@cucumber/language-service/dist");
        fs::create_dir_all(dist.join("cjs")).unwrap();
        fs::write(dist.join("gherkin.wasm"), b"w").unwrap();
        fs::write(dist.join("index.js"), b"j").unwrap();
        fs::create_dir_all(modules.join("@cucumber/language-server")).unwrap();
        nest_wasm(&modules, "@cucumber/language-server", "@cucumber/language-service").unwrap();
        let nested = modules.join("@cucumber/language-server/node_modules/@cucumber/language-service/dist");
        assert!(nested.join("gherkin.wasm").is_file());
        assert!(!nested.join("index.js").exists());
        nest_wasm(&modules, "@cucumber/language-server", "@cucumber/language-service").unwrap();
        let _ = fs::remove_dir_all(&modules);
    }

    #[test]
    #[ignore]
    fn real_vsx_install() {
        let dir = std::env::temp_dir().join(format!("cooper-real-vsx-{}", std::process::id()));
        let _ = fs::create_dir_all(&dir);
        let ids: Vec<String> = std::env::var("COOPER_REAL_IDS").unwrap_or_else(|_| "luau-lsp,shellcheck".into()).split(',').map(String::from).collect();
        let mut failed = Vec::new();
        for id in ids {
            let channel: Channel<String> = Channel::new(|_| Ok(()));
            match install_from_vsx(spec(&id).unwrap(), &dir, &channel) {
                Ok(list) => println!("{id:<22} {} {}", list[0].1.version, list[0].1.command),
                Err(e) => {
                    println!("{id:<22} FAILED {e}");
                    failed.push(id);
                }
            }
        }
        let _ = fs::remove_dir_all(&dir);
        assert!(failed.is_empty(), "failed: {failed:?}");
    }

    #[test]
    #[ignore]
    fn real_vsx_backups() {
        let mut failed = Vec::new();
        for s in SPECS.iter().filter(|s| vsx_backup(s).is_some()) {
            let (namespace, name, _) = vsx_backup(s).unwrap();
            let r = openvsx_release(namespace, name, Some(vsx_platform()));
            println!("{:<22} {:?}", s.id, r.as_ref().map(|r| (&r.0, r.1.len(), &r.2)));
            if r.is_err() || r.as_ref().is_ok_and(|r| r.1.len() != 64) {
                failed.push(s.id);
            }
        }
        assert!(failed.is_empty(), "no Open VSX build for {failed:?}");
    }

    #[test]
    #[ignore]
    fn real_sources() {
        let mut failed = Vec::new();
        for s in SPECS {
            if s.windows_only {
                continue;
            }
            let v = latest(s);
            let url = match &s.kind {
                Kind::Github { repo, asset, test, .. } => latest_asset(repo, *asset, test).map(|r| r.0).unwrap_or_default(),
                Kind::Jdtls => jdtls_release().map(|r| r.0).unwrap_or_default(),
                Kind::Kotlin => kotlin_release().map(|r| r.0).unwrap_or_default(),
                Kind::Flutter => flutter_release().map(|r| r.0).unwrap_or_default(),
                Kind::Pses => latest_asset("PowerShell/PowerShellEditorServices", pses_asset, "pses-test.zip").map(|r| r.0).unwrap_or_default(),
                Kind::Hashicorp { product } => hashicorp_release(product).map(|r| r.0).unwrap_or_default(),
                _ => String::new(),
            };
            println!("{:<28} {:?} {}", s.id, v, url);
            if v.is_err() {
                failed.push(s.id);
            }
        }
        assert!(failed.is_empty(), "no latest version for {failed:?}");
    }

    #[test]
    #[ignore]
    fn real_install() {
        let dir = std::env::temp_dir().join(format!("cooper-real-install-{}", std::process::id()));
        crate::secrets::init_at(dir.clone());
        let ids: Vec<String> = std::env::var("COOPER_REAL_IDS").unwrap_or_else(|_| "ruff,shfmt,taplo,marksman,typos,shellcheck,codelldb,lua-language-server".into()).split(',').map(String::from).collect();
        let mut failed = Vec::new();
        for id in ids {
            let s = spec(&id).unwrap();
            let channel: Channel<String> = Channel::new(|_| Ok(()));
            match install(s, &channel) {
                Ok(list) => {
                    for (cmd, l) in list {
                        let meta = fs::metadata(&l.command);
                        let head = fs::read(&l.command).map(|b| b.iter().take(4).map(|x| format!("{x:02x}")).collect::<String>()).unwrap_or_default();
                        println!("{id:<22} {cmd:<20} {} {} bytes={} head={head}", l.version, l.command.rsplit('/').take(3).collect::<Vec<_>>().join("<"), meta.map(|m| m.len()).unwrap_or(0));
                    }
                }
                Err(e) => {
                    println!("{id:<22} FAILED {e}");
                    failed.push(id);
                }
            }
        }
        let _ = fs::remove_dir_all(&dir);
        assert!(failed.is_empty(), "failed: {failed:?}");
    }

    fn run_for(command: &str, args: &[String], input: Option<&str>, secs: u64) -> (Option<i32>, String) {
        let mut child = match std::process::Command::new(command)
            .args(args)
            .stdin(if input.is_some() { std::process::Stdio::piped() } else { std::process::Stdio::null() })
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .spawn()
        {
            Ok(c) => c,
            Err(e) => return (None, format!("could not start: {e}")),
        };
        if let (Some(text), Some(mut stdin)) = (input, child.stdin.take()) {
            let _ = std::io::Write::write_all(&mut stdin, text.as_bytes());
        }
        let started = std::time::Instant::now();
        loop {
            if let Ok(Some(_)) = child.try_wait() {
                break;
            }
            if started.elapsed() > Duration::from_secs(secs) {
                let _ = child.kill();
                break;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        let out = child.wait_with_output().ok();
        let code = out.as_ref().and_then(|o| o.status.code());
        let text = out.map(|o| format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr))).unwrap_or_default();
        (code, text)
    }

    #[test]
    #[ignore]
    fn real_run() {
        let dir = std::env::temp_dir().join(format!("cooper-real-run-{}", std::process::id()));
        crate::secrets::init_at(dir.clone());
        let ids: Vec<String> = std::env::var("COOPER_REAL_IDS")
            .unwrap_or_else(|_| "ruff,shfmt,shellcheck,typos,taplo,marksman,lua-language-server,codelldb,netcoredbg,clang-format,google-java-format,zls,rust-analyzer,clangd,ktlint,prettier,bash-language-server,basedpyright".into())
            .split(',')
            .map(String::from)
            .collect();
        let sample = dir.join("sample");
        fs::create_dir_all(&sample).unwrap();
        fs::write(sample.join("run.sh"), "#!/bin/sh\necho  $1\n").unwrap();
        fs::write(sample.join("notes.txt"), "this is teh text\n").unwrap();
        let mut failed = Vec::new();
        for id in ids {
            let s = spec(&id).unwrap();
            let channel: Channel<String> = Channel::new(|_| Ok(()));
            let list = match install(s, &channel) {
                Ok(l) => l,
                Err(e) => {
                    println!("{id:<22} INSTALL FAILED {e}");
                    failed.push(id);
                    continue;
                }
            };
            let (cmd, l) = &list[0];
            let mut args = l.args.clone();
            let check = match id.as_str() {
                "shfmt" => {
                    let (code, out) = run_for(&l.command, &args, Some("echo  $1\n"), 20);
                    (code == Some(0) && out.trim() == "echo $1", out)
                }
                "shellcheck" => {
                    args.extend(["-f".into(), "gcc".into(), sample.join("run.sh").to_string_lossy().to_string()]);
                    let (_, out) = run_for(&l.command, &args, None, 20);
                    (out.contains("SC2086"), out)
                }
                "typos" => {
                    args.push(sample.join("notes.txt").to_string_lossy().to_string());
                    let (_, out) = run_for(&l.command, &args, None, 20);
                    (out.contains("teh") && out.contains("the"), out)
                }
                "ruff" => {
                    args.extend(["format".into(), "-".into()]);
                    let (code, out) = run_for(&l.command, &args, Some("x = {  'a':1 }\n"), 20);
                    (code == Some(0) && out.trim() == "x = {\"a\": 1}", out)
                }
                "clang-format" => {
                    let (code, out) = run_for(&l.command, &args, Some("int main(void){return 0;}\n"), 20);
                    (code == Some(0) && out.contains("return 0;"), out)
                }
                "google-java-format" => {
                    args.push("-".into());
                    let (code, out) = run_for(&l.command, &args, Some("class   A{}\n"), 60);
                    (code == Some(0) && out.trim() == "class A {}", out)
                }
                "prettier" => {
                    args.extend(["--stdin-filepath".into(), "a.js".into()]);
                    let (code, out) = run_for(&l.command, &args, Some("const a = {b:1}\n"), 60);
                    (code == Some(0) && out.trim() == "const a = { b: 1 };", out)
                }
                "ktlint" => {
                    args.extend(["--format".into(), "--stdin".into(), "--log-level=none".into()]);
                    let (code, out) = run_for(&l.command, &args, Some("fun main( ) { println( 1 ) }\n"), 120);
                    (matches!(code, Some(0) | Some(1)) && out.contains("fun main() {"), out)
                }
                _ => {
                    args.push("--version".into());
                    let (code, out) = run_for(&l.command, &args, None, 30);
                    (code.is_some() && !out.trim().is_empty(), out)
                }
            };
            let first = check.1.lines().map(str::trim).find(|x| !x.is_empty()).unwrap_or("").chars().take(90).collect::<String>();
            println!("{id:<22} {cmd:<24} {:<12} {} {first}", l.version, if check.0 { "OK  " } else { "FAIL" });
            if !check.0 {
                failed.push(id);
            }
        }
        let _ = fs::remove_dir_all(&dir);
        assert!(failed.is_empty(), "failed: {failed:?}");
    }


    fn handshake(command: &str, args: &[String], root: &Path, secs: u64) -> Result<String, String> {
        use std::io::{BufRead, Read, Write};
        let mut child = std::process::Command::new(command)
            .args(args)
            .current_dir(root)
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::null())
            .spawn()
            .map_err(|e| format!("could not start: {e}"))?;
        let uri = format!("file://{}", root.to_string_lossy());
        let init = serde_json::json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": { "processId": null, "rootUri": uri, "workspaceFolders": [{ "uri": uri, "name": "sample" }], "capabilities": {} } }).to_string();
        let mut stdin = child.stdin.take().unwrap();
        stdin.write_all(format!("Content-Length: {}\r\n\r\n{init}", init.len()).as_bytes()).map_err(|e| e.to_string())?;
        stdin.flush().ok();
        let stdout = child.stdout.take().unwrap();
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let mut reader = std::io::BufReader::new(stdout);
            loop {
                let mut len = 0usize;
                loop {
                    let mut line = String::new();
                    if reader.read_line(&mut line).unwrap_or(0) == 0 {
                        return;
                    }
                    let line = line.trim_end();
                    if line.is_empty() {
                        break;
                    }
                    if let Some(v) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                        len = v.trim().parse().unwrap_or(0);
                    }
                }
                let mut body = vec![0u8; len];
                if reader.read_exact(&mut body).is_err() {
                    return;
                }
                let msg: serde_json::Value = serde_json::from_slice(&body).unwrap_or_default();
                if msg["id"] == 1 {
                    let _ = tx.send(msg);
                    return;
                }
            }
        });
        let got = rx.recv_timeout(Duration::from_secs(secs));
        let exit = serde_json::json!({ "jsonrpc": "2.0", "method": "exit" }).to_string();
        let _ = stdin.write_all(format!("Content-Length: {}\r\n\r\n{exit}", exit.len()).as_bytes());
        drop(stdin);
        std::thread::sleep(Duration::from_millis(200));
        let _ = child.kill();
        let _ = child.wait();
        let msg = got.map_err(|_| "no answer to initialize".to_string())?;
        if let Some(err) = msg.get("error") {
            return Err(format!("initialize failed: {err}"));
        }
        let caps = msg["result"]["capabilities"].as_object().ok_or("no capabilities in the answer")?;
        let name = msg["result"]["serverInfo"]["name"].as_str().unwrap_or("").to_string();
        Ok(format!("{} capabilities {}", caps.len(), name))
    }

    #[test]
    #[ignore]
    fn real_run_lsp() {
        let dir = std::env::temp_dir().join(format!("cooper-real-lsp-{}", std::process::id()));
        crate::secrets::init_at(dir.clone());
        let root = dir.join("sample");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("Cargo.toml"), "[package]\nname = \"sample\"\nversion = \"0.1.0\"\nedition = \"2021\"\n").unwrap();
        fs::create_dir_all(root.join("src")).unwrap();
        fs::write(root.join("src/main.rs"), "fn main() {}\n").unwrap();
        let servers: &[(&str, &[&str])] = &[
            ("basedpyright", &["--stdio"]),
            ("bash-language-server", &["start"]),
            ("yaml-language-server", &["--stdio"]),
            ("taplo", &["lsp", "stdio"]),
            ("marksman", &["server"]),
            ("lua-language-server", &[]),
            ("clangd", &[]),
            ("zls", &[]),
            ("rust-analyzer", &[]),
            ("dockerfile-language-server", &["--stdio"]),
            ("svelte-language-server", &["--stdio"]),
            ("intelephense", &["--stdio"]),
            ("vue-language-server", &["--stdio"]),
        ];
        let only = std::env::var("COOPER_REAL_IDS").ok();
        let mut failed = Vec::new();
        for (id, extra) in servers {
            if only.as_ref().is_some_and(|o| !o.split(',').any(|x| x == *id)) {
                continue;
            }
            let s = spec(id).unwrap();
            let channel: Channel<String> = Channel::new(|_| Ok(()));
            let list = match install(s, &channel) {
                Ok(l) => l,
                Err(e) => {
                    println!("{id:<28} INSTALL FAILED {e}");
                    failed.push(id.to_string());
                    continue;
                }
            };
            for (cmd, l) in &list {
                let mut args = l.args.clone();
                args.extend(extra.iter().map(|a| a.to_string()));
                match handshake(&l.command, &args, &root, 90) {
                    Ok(info) => println!("{cmd:<28} {:<12} OK   {info}", l.version),
                    Err(e) => {
                        println!("{cmd:<28} {:<12} FAIL {e}", l.version);
                        failed.push(cmd.clone());
                    }
                }
            }
        }
        let _ = fs::remove_dir_all(&dir);
        assert!(failed.is_empty(), "failed: {failed:?}");
    }


    struct Dap {
        child: std::process::Child,
        stdin: std::process::ChildStdin,
        rx: std::sync::mpsc::Receiver<serde_json::Value>,
        seq: i64,
    }

    impl Dap {
        fn start(command: &str, args: &[&str], cwd: &Path) -> Dap {
            use std::io::{BufRead, Read};
            let mut child = std::process::Command::new(command).args(args).current_dir(cwd)
                .stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::null())
                .spawn().expect("debug adapter did not start");
            let stdin = child.stdin.take().unwrap();
            let stdout = child.stdout.take().unwrap();
            let (tx, rx) = std::sync::mpsc::channel();
            std::thread::spawn(move || {
                let mut reader = std::io::BufReader::new(stdout);
                loop {
                    let mut len = 0usize;
                    loop {
                        let mut line = String::new();
                        if reader.read_line(&mut line).unwrap_or(0) == 0 {
                            return;
                        }
                        let line = line.trim_end();
                        if line.is_empty() {
                            break;
                        }
                        if let Some(v) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                            len = v.trim().parse().unwrap_or(0);
                        }
                    }
                    let mut body = vec![0u8; len];
                    if reader.read_exact(&mut body).is_err() {
                        return;
                    }
                    if tx.send(serde_json::from_slice(&body).unwrap_or_default()).is_err() {
                        return;
                    }
                }
            });
            Dap { child, stdin, rx, seq: 0 }
        }

        fn send(&mut self, command: &str, arguments: serde_json::Value) -> i64 {
            use std::io::Write;
            self.seq += 1;
            let body = serde_json::json!({ "seq": self.seq, "type": "request", "command": command, "arguments": arguments }).to_string();
            let _ = self.stdin.write_all(format!("Content-Length: {}\r\n\r\n{body}", body.len()).as_bytes());
            let _ = self.stdin.flush();
            self.seq
        }

        fn wait(&self, secs: u64, want: impl Fn(&serde_json::Value) -> bool) -> Result<serde_json::Value, String> {
            let end = std::time::Instant::now() + Duration::from_secs(secs);
            loop {
                let left = end.saturating_duration_since(std::time::Instant::now());
                let msg = self.rx.recv_timeout(left).map_err(|_| "timed out".to_string())?;
                if want(&msg) {
                    return Ok(msg);
                }
            }
        }

        fn ask(&mut self, command: &str, arguments: serde_json::Value, secs: u64) -> Result<serde_json::Value, String> {
            let id = self.send(command, arguments);
            let r = self.wait(secs, |m| m["type"] == "response" && m["request_seq"] == id)?;
            if r["success"] == true { Ok(r["body"].clone()) } else { Err(format!("{command} failed: {}", r["message"])) }
        }
    }

    #[test]
    #[ignore]
    fn real_run_dart() {
        let dir = std::env::temp_dir().join(format!("cooper-real-dart-{}", std::process::id()));
        crate::secrets::init_at(dir.clone());
        let s = spec("dart").unwrap();
        let channel: Channel<String> = Channel::new(|_| Ok(()));
        let list = install(s, &channel).expect("Dart SDK install failed");
        let dart = list[0].1.command.clone();
        let (code, out) = run_for(&dart, &["--version".to_string()], None, 60);
        println!("dart --version: {:?} {}", code, out.trim());
        assert!(out.contains("Dart SDK version"), "{out}");
        let root = dir.join("app");
        fs::create_dir_all(root.join("bin")).unwrap();
        fs::write(root.join("pubspec.yaml"), "name: app\nenvironment:\n  sdk: ^3.0.0\n").unwrap();
        let main = root.join("bin").join("app.dart");
        fs::write(&main, "int add(int a, int b) {\n  final sum = a + b;\n  return sum;\n}\n\nvoid main() {\n  print('total ${add(2, 3)}');\n}\n").unwrap();
        let lsp = handshake(&dart, &["language-server".into(), "--protocol=lsp".into(), "--client-id=cooper-studio".into()], &root, 120);
        println!("language server: {lsp:?}");
        assert!(lsp.is_ok());
        let mut dap = Dap::start(&dart, &["debug_adapter"], &root);
        let caps = dap.ask("initialize", serde_json::json!({ "clientID": "cooper", "adapterID": "dart", "linesStartAt1": true, "columnsStartAt1": true, "pathFormat": "path" }), 60).expect("initialize");
        println!("debug adapter capabilities: {}", caps.as_object().map(|o| o.len()).unwrap_or(0));
        let launch = dap.send("launch", serde_json::json!({ "type": "dart", "request": "launch", "program": main.to_string_lossy(), "cwd": root.to_string_lossy(), "console": "debugConsole", "stopOnEntry": false }));
        dap.wait(120, |m| m["type"] == "event" && m["event"] == "initialized").expect("initialized event");
        let bps = dap.ask("setBreakpoints", serde_json::json!({ "source": { "path": main.to_string_lossy() }, "breakpoints": [{ "line": 3 }] }), 60).expect("setBreakpoints");
        println!("breakpoints: {}", bps["breakpoints"]);
        dap.ask("configurationDone", serde_json::json!({}), 60).expect("configurationDone");
        let _ = dap.wait(60, |m| m["type"] == "response" && m["request_seq"] == launch);
        let mut skipped = Vec::new();
        let stopped = loop {
            let ev = dap.wait(180, |m| m["type"] == "event" && m["event"] == "stopped").expect("stopped at the breakpoint");
            if ev["body"]["reason"] == "breakpoint" {
                break ev;
            }
            skipped.push(ev["body"]["reason"].to_string());
            dap.ask("continue", serde_json::json!({ "threadId": ev["body"]["threadId"] }), 60).expect("continue after the first stop");
        };
        println!("skipped stops: {skipped:?}");
        let thread = stopped["body"]["threadId"].clone();
        let stack = dap.ask("stackTrace", serde_json::json!({ "threadId": thread, "levels": 5 }), 60).expect("stackTrace");
        let top = &stack["stackFrames"][0];
        println!("stopped: reason={} at {} line {}", stopped["body"]["reason"], top["name"], top["line"]);
        let value = dap.ask("evaluate", serde_json::json!({ "expression": "sum", "frameId": top["id"], "context": "watch" }), 60).expect("evaluate");
        println!("sum = {}", value["result"]);
        dap.ask("continue", serde_json::json!({ "threadId": thread }), 60).expect("continue");
        let printed = dap.wait(120, |m| m["type"] == "event" && m["event"] == "output" && m["body"]["output"].as_str().unwrap_or("").contains("total 5"));
        println!("program output seen: {}", printed.is_ok());
        let _ = dap.child.kill();
        let _ = dap.child.wait();
        let _ = fs::remove_dir_all(&dir);
        assert_eq!(top["line"], 3);
        assert_eq!(value["result"], "5");
        assert!(printed.is_ok());
    }

}
