# Cooper trademarks and brand assets

The **code** of Cooper Studio is open source under the [Apache License 2.0](LICENSE).
The **name and logo are not**. You can use the code, but not the name or the logo.
If you fork Cooper, give your fork its own name and logo.

## What is protected

These are trademarks and copyrighted brand assets of Mustafa Anik and Sheolware
([sheolware.com](https://sheolware.com)).
All rights are reserved, and they are not covered by the Apache License:

- The names **Cooper** and **Cooper Studio**, used for a code editor or developer tool
- The hen logo, in every size and format:
  - `cooper-tavuk-icon.png`
  - everything in `src-tauri/icons/`
  - the logo image embedded in `src/index.html` (the splash `splash-mark` image)
  - the logo image embedded in `src/style.css` (the `--app-logo` variable)
- Artwork made from the logo, such as the spinning splash coin and the hen drawn
  in code characters on the welcome screen

## What you may do without asking

- Use, study, change and share the code under the Apache License 2.0.
- Share **unchanged** official builds of Cooper Studio under the Cooper name.
- Say truthfully that your project is "based on Cooper Studio" or "a fork of
  Cooper Studio", in plain text, without the logo and without suggesting that
  your project is official or endorsed.
- Write extensions, themes and MCP servers that work with Cooper, and say they
  are "for Cooper Studio".

## What you may not do

- Publish a modified version, or a build you made yourself, as "Cooper" or
  "Cooper Studio", or under a name that can be confused with it.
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
   Apache License requires.

## Questions

If you are not sure whether your use is fine, open an issue in the Cooper
Studio repository and ask before you publish.
