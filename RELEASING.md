# Releasing Cooper Studio

Releases are built by GitHub Actions (`.github/workflows/release.yml`). The
workflow runs in the `sheolware-art/cooper-studio` repository whenever a tag like
`v1.2.3` is pushed.

It builds these files:

- **Linux x86_64 and arm64:** one self-extracting installer each, `cooper-studio-<version>-linux-<arch>.sh`, plus a `.deb`, an `.rpm` and an AppImage, built on Ubuntu 22.04 so they run on older distributions too
- **macOS:** one universal app (Apple silicon and Intel) as `.app.tar.gz` for the installer and the updater, plus a `.dmg`
- **Windows x64:** an NSIS `-setup.exe` and an `.msi`
- **`install.sh` and `install-mac.sh`:** the one-line installers, with this repository's name filled in

The packages are also uploaded under names without the version, so a link
like `releases/latest/download/<name>` always gets the newest one:

- `cooper-studio-linux-<arch>.deb`, `.rpm`, `.AppImage` and `cooper-studio-linux-<arch>-installer.sh`, where `<arch>` is `x86_64` or `aarch64`
- `cooper-studio-macos-universal.dmg`
- `cooper-studio-windows-x64-setup.exe` and `cooper-studio-windows-x64.msi`

The Sheolware website links to these names, so keep them when changing the workflow.

It also makes `latest.json`, the file that installed copies of Cooper read to
find updates. The release is created as a **draft**.

## One-time setup

1. Create the GitHub organisation `sheolware` and the repository `cooper`.
2. In the repository, open **Settings → Secrets and variables → Actions** and add
   these two secrets:
   - `TAURI_SIGNING_PRIVATE_KEY`: the whole content of `~/.tauri/cooper-updater.key`
   - `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: leave it empty, because the key has
     no password
3. Back up `~/.tauri/cooper-updater.key` somewhere safe and offline, such as a
   password manager or an encrypted USB stick.

### Why the updater key matters

Every installed copy of Cooper has the public half of this key built in
(`plugins.updater.pubkey` in `src-tauri/tauri.conf.json`). Cooper only installs
an update that is signed with the private half.

- **If the key is lost,** existing installs can never update themselves again.
  Users would have to download a new version by hand.
- **If the key leaks,** someone else could sign a fake update.

Never commit the key, and never paste it anywhere but the GitHub secret.

## Cutting a release

1. Set the version everywhere at once:

   ```bash
   node scripts/set-version.mjs 1.0.5
   ```

   This updates `package.json`, `package-lock.json`, `src-tauri/tauri.conf.json`,
   `src-tauri/Cargo.toml` and `Cargo.lock`. Run it without a version to see the
   current one.

2. Commit and tag:

   ```bash
   git commit -am "Cooper 1.0.5"
   git tag v1.0.5
   git push origin main v1.0.5
   ```

   The workflow refuses a tag that does not match the version in the files.

3. Wait for the **Release** workflow to finish. It takes about 15–25 minutes.

4. Open the draft release on GitHub. Write the notes, then click **Publish**.
   Installed copies of Cooper only see the new version after you publish.

## How updates reach users

Cooper reads this address:

```
https://github.com/sheolware-art/cooper-studio/releases/latest/download/latest.json
```

`releases/latest` always points to the newest published release that is not a
pre-release.

- **Windows and AppImage copies** download the update, check its signature,
  install it and restart.
- **`.deb` and `.rpm` copies** show the new version and open the releases page.

To test against another server, start Cooper with `COOPER_UPDATE_URL` set to a
`latest.json` address.

## Code signing

### Windows (not signed yet)

The Windows installer is not code-signed yet, so SmartScreen warns about an
unknown publisher. The update signature above is separate from this: updates are
always checked.

To sign later, choose one of these:

- **Azure Trusted Signing.** The cheapest route for a company; Sheolware needs to
  pass identity validation.
  1. Install the `trusted-signing-cli` tool in the Windows job.
  2. Add this to `src-tauri/tauri.conf.json`:

     ```json
     "bundle": { "windows": { "signCommand": "trusted-signing-cli -e https://<region>.codesigning.azure.net -a <account> -c <profile> %1" } }
     ```

  3. Add the `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET` and `AZURE_TENANT_ID`
     secrets, and pass them as `env` to the tauri-action step.
- **An OV or EV certificate from a certificate authority:**
  1. Import the `.pfx` in the Windows job.
  2. Set these in `bundle.windows`:
     - `certificateThumbprint`
     - `digestAlgorithm: "sha256"`
     - `timestampUrl` (for example `http://timestamp.digicert.com`)

Whichever you choose, also replace `"publisher": "Sheolware"` with the exact
company name on the certificate.

### Linux

Linux packages do not need code signing to install. The AppImage and the updates
are checked with the updater key. To sign the `.deb` and `.rpm` with GPG later,
add a step after the build that runs `dpkg-sig` and `rpm --addsign` on them.

## Before the first public release

- [ ] Buy the `sheolware.com` domain. The README, NOTICE, TRADEMARK.md and
      `Cargo.toml` already point to `sheolware.com`.
- [ ] Create the `sheolware-art/cooper-studio` repository and add the two secrets.
- [ ] Back up the updater key.
- [ ] Push a test tag such as `v1.0.5-rc.1`. Check that every file is in the
      draft release, then delete the draft.
