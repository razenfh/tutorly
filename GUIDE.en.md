[Русский](GUIDE.ru.md) · [Українська](GUIDE.uk.md) · English

# Tutorly: step-by-step guide (Arch Linux and AUR)

What is covered here: how to merge the changes, check the app, install it as a package so that it appears in the application menu, and, if you like, publish the package to the AUR.

What has already been done in the `tutorly` branch:

- the app has been renamed **Tutorly** and has a new icon with a book;
- the purple and blue theme has been removed; the design is strict and minimalist, with light and dark themes (a moon or sun button and a choice in settings);
- an Arch package (`packaging/arch/PKGBUILD`), a menu shortcut and a launcher have been added.

The steps follow. Steps 1–4 are what you need to have the app installed. Steps 5–6 are only for the AUR.

---

## Step 1. Merge the changes into `main`

All the changes are in one branch, `tutorly` (it already includes `redesign-minimal` and `arch-package`).

**Through GitHub (easiest):**

1. Open https://github.com/razenfh/tutorly/pull/new/tutorly
2. Click **Create pull request**, review the changes, then click **Merge pull request**.

**Or from the terminal:**

```
git clone https://github.com/razenfh/tutorly.git     # if you don't have the repository locally yet
cd tutorly
git fetch origin
git checkout main
git merge origin/tutorly
git push origin main
```

The old branches `redesign-minimal` and `arch-package` can be deleted afterwards; they are fully contained in `tutorly`.

> Important: `PKGBUILD` builds the package from the `main` branch. Until the changes are merged, the package will be built from the old code (without the new icon and theme).

---

## Step 2. Check the app without installing it

This is a quick check that everything starts.

```
sudo pacman -S --needed nodejs npm
cd tutorly
npm install
npm start
```

What you should see: a "Tutorly" window, and the moon or sun icon in the header switches the theme. If you click "Show an example" in an empty app, test students and lessons will appear.

If Electron complains about `chrome-sandbox`, run it like this: `npx electron . --no-sandbox`.

---

## Step 3. Build and install the package (it will appear in the menu)

```
cd tutorly
git pull
cd packaging/arch
makepkg -si
```

`makepkg` downloads the sources from GitHub, builds the `tutorly-git` package and installs it through `pacman` (`-s` installs the `electron` dependency, `-i` installs the finished package). You will be asked for your `sudo` password.

After installation:

- "Tutorly" will appear in the application menu in the "Education" category;
- you can start the app with the `tutorly` command;
- the data is stored in `~/.config/tutorly`.

**If you used "Tutor's Journal" before:** on first launch the `~/.config/zhurnal-repetitora` folder is renamed to `~/.config/tutorly` automatically, and your lessons and students are kept. To be safe, make a copy before updating: "Settings → Save a data backup".

**Want to check before merging into `main`?** Open `packaging/arch/PKGBUILD` and temporarily replace `#branch=main` with `#branch=tutorly`. Change it back after checking.

**If the shortcut or icon did not appear:**

1. Log out and back in (not every shell refreshes its menu straight away).
2. Run `sudo gtk-update-icon-cache /usr/share/icons/hicolor` and `sudo update-desktop-database`.
3. Run `tutorly` from the terminal and check for errors.

**Custom Electron flags** (for example, for graphics problems) can be put in `~/.config/tutorly-flags.conf`, one per line, for example `--disable-gpu`.

**Uninstall the app:** `sudo pacman -R tutorly-git`. The data folder is not removed.

---

## Step 4. Choose a licence

There is no `LICENSE` file in the repository. For personal use that does not matter, but for the AUR it is better to decide.

1. Choose a licence (if you are not sure, MIT is the usual choice: it can be used freely, you only need to keep the author's name). More details: https://choosealicense.com
2. Put the licence text in a `LICENSE` file at the root of the repository and commit it to `main`.
3. In `packaging/arch/PKGBUILD`, replace the line `license=('custom')` with, for example, `license=('MIT')` and delete the `TODO` comment.
4. For MIT, BSD and similar licences, Arch requires the licence text to be included in the package. Add this line at the end of the `package()` function:

```
  install -Dm644 LICENSE "$pkgdir/usr/share/licenses/$pkgname/LICENSE"
```

If you do not want to choose a licence yet, the package will still build and install locally for you. Come back to this step for the AUR.

---

## Step 5. Prepare for the AUR

1. **Account.** Register at https://aur.archlinux.org (you already have one).
2. **SSH key.** If you don't have a key:
   ```
   ssh-keygen -t ed25519 -C "aur"
   cat ~/.ssh/id_ed25519.pub
   ```
   Copy the output and paste it into your AUR profile: **My Account → SSH Public Key**.
3. **Is the package name free?** Search: https://aur.archlinux.org/packages?K=tutorly . If someone else has already taken the `tutorly-git` package, choose another name (for example `tutorly-app-git`) and change `pkgname` in `PKGBUILD`.
4. **Checking the package.**
   ```
   sudo pacman -S --needed namcap
   cd packaging/arch
   makepkg
   namcap PKGBUILD tutorly-git-*.pkg.tar.zst
   ```
   Warnings about `electron` and dependencies can be judged on their merits; only genuine errors are critical.

---

## Step 6. Upload the package to the AUR

The AUR only accepts the `master` branch, so we clone with that branch name (the setting applies to this command only).

```
git -c init.defaultBranch=master clone ssh://aur@aur.archlinux.org/tutorly-git.git aur-tutorly-git
```

Git will say that you are cloning an empty repository: that is expected.

```
cd aur-tutorly-git
cp ../tutorly/packaging/arch/PKGBUILD .
makepkg --printsrcinfo > .SRCINFO
git add PKGBUILD .SRCINFO
git commit -m "Initial import"
git push origin master
```

If `git push` fails with a branch error, run `git push origin HEAD:master`.

In a minute the package will appear at https://aur.archlinux.org/packages/tutorly-git .

**Fill in the maintainer.** The first line of `PKGBUILD` reads `# Maintainer: razenfh`. You can change it to `# Maintainer: Name <email>`.

**Updates.** For `-git` packages you do not need to publish a new version with every commit: the version is worked out at build time. You only need to change and push to the AUR again when you edit `PKGBUILD` itself, regenerating `.SRCINFO` each time. Users of `yay` update such packages with `yay -Syu --devel`.

---

## Extra: AppImage

If you want a single executable file with no installation:

```
sudo pacman -S --needed fuse2
npm install
npm run dist
```

The finished file appears in `dist/` (named like `Tutorly-0.1.0.AppImage`). To run it: `chmod +x dist/*.AppImage && ./dist/*.AppImage`. An AppImage does not add itself to the application menu; that is what the package from step 3 is for.

---

## What I did not change

- The server for the shared whiteboard (`server/`): names such as `/opt/zhurnal-board`, the `zhurnal` user and the `zhurnal-board` service stayed as they were, so as not to break an already deployed server. They do not affect how it works. Only the descriptions changed.
- The mobile app has been renamed Tutorly (name, `slug`, `com.example.tutorly` identifiers). Before publishing to the stores, replace `com.example.tutorly` with your own identifier, as described in `mobile/README.md`.

## What I did not check

This app and package were built in an environment without Arch, so I did not check the real `makepkg`, the Electron window launching, or the shortcut appearing in your shell. What I did check: installing the files from `PKGBUILD` into a test folder, running the launcher with a stand-in Electron, moving data from the old folder, and rendering the interface and icon in a browser. If something goes wrong, start by running `tutorly` from the terminal and looking at the output.
