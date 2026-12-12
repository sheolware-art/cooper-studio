# Cooper trademarks and brand assets

The **code** of Cooper Studio is open source under the [GNU General Public License v3.0 or later](LICENSE).
The **name and logo are not**. You can use the code, but not the name or the logo.
If you fork Cooper, give your fork its own name and logo.

## What is protected

These are trademarks and copyrighted brand assets of Mustafa Anik and Sheolware
([sheolware.com](https://sheolware.com)).
All rights are reserved, and they are not covered by the GNU General Public License:

- The names **Cooper** and **Cooper Studio**, used for a code editor or developer tool
- The hen logo, in every size and format:
  - `cooper-tavuk-icon.png`
  - everything in `src-tauri/icons/`
  - the logo image embedded in `src/index.html` (the splash `splash-mark` image)
  - the logo image embedded in `src/style.css` (the `--app-logo` variable)
- Artwork made from the logo, such as the spinning splash coin and the hen drawn
  in code characters on the welcome screen

## What you may do without asking

- Use, study, change and share the code under the GNU General Public License v3.0 or later.
- Share **unchanged** official builds of Cooper Studio under the Cooper name.
- Say truthfully that your project is "based on Cooper Studio" or "a fork of
  Cooper Studio", in plain text, without the logo and without suggesting that
  your project is official or endorsed.
- Write extensions, themes and MCP servers that work with Cooper, and say they
  are "for Cooper Studio".

## Packages from distributions and app stores

Linux distributions, app stores and package managers that people trust are
welcome to package Cooper Studio **under the name Cooper Studio, with the hen
logo**. This covers, among others:

- Flathub and other Flatpak repositories, and the Snap Store
- Debian, Ubuntu, Fedora, openSUSE, Arch Linux and the AUR, NixOS, Gentoo,
  Alpine, Void, Solus, and the distributions built on them
- Homebrew, MacPorts, winget, Scoop, Chocolatey
- FreeBSD ports and other BSD package collections

You may build Cooper Studio from the source yourself, and you may make the
changes a package needs:

- build fixes and changes to install paths
- using the system's copies of libraries instead of the bundled ones
- turning off Cooper's own updater, so updates come from your package manager
- security fixes and fixes backported from newer Cooper versions
- the packaging files themselves (manifests, spec files, desktop files,
  metainfo, sandbox permissions)

In return, please:

1. Keep the features, the name, the logo and the look as they are. A package
   that adds, removes or changes features is a fork, and needs its own name.
2. Make it clear where the package comes from, for example "packaged by the
   Debian team", so people know it is not an official Sheolware build. Send bug
   reports that are about your packaging to your own tracker.
3. Keep the `LICENSE` and `NOTICE` files.

You do not need to ask first. We are glad to hear about your package, though:
open an issue in the Cooper Studio repository and we will list it and help
where we can.

## What you may not do

- Publish a modified version as "Cooper" or "Cooper Studio", or under a name
  that can be confused with it. (Packages from distributions and app stores,
  as described above, are welcome.)
- Use the hen logo, or a look-alike, for your fork, product, website or store
  listing.
- Suggest that your fork, service or company is made or approved by the Cooper
  Studio author or by Sheolware.

## If you fork Cooper

Before you share your fork:

1. Pick a new name and change it everywhere users see it: the window title,
   `productName` in `src-tauri/tauri.conf.json`, the package names and the about text.
2. Change the app identifier `com.cooper.studio` in `src-tauri/tauri.conf.json`,
   so your app does not overwrite Cooper's settings and data.
3. Replace every file and embedded image listed under "What is protected"
   with your own logo.
4. Keep the `LICENSE` and `NOTICE` files and the copyright notices, as the
   GNU General Public License requires. Your fork must stay under the same
   license, with its full source code available to its users.

## Questions

If you are not sure whether your use is fine, open an issue in the Cooper
Studio repository and ask before you publish.
