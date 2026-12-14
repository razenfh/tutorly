[Русский](README.md) · [Українська](README.uk.md) · English

# Journal and shared whiteboard server

A small Node.js server. It does two things:

1. **Stores your journal** (students, lessons, payments, homework) and syncs it with the app. Each student has a permanent page at a link: the student and parents see their lessons, reschedulings with reasons and homework, and can also mark “I’ve handed it in”. The app keeps working without a network; the data is kept both on your computer and on the server.
2. **Provides a shared whiteboard**: the student opens the lesson whiteboard from a link and you draw together in real time.

The tutor’s app connects to the server by itself; students do not need to install anything.

## Accounts, roles and courses

On first launch of the app, a person chooses “I’m a student”, “I’m a parent” or “I’m a tutor” and creates an account: name, login and password, no email needed. The tutor adds a student, and the student gets a “course” (one student = one course, as in Classroom) with two codes: one for the student and one for the parent. The student or parent enters the code in their app and sees the course: lessons, reschedulings with reasons, homework. The student can mark “I’ve handed it in” and open the lesson whiteboard; the parent can only look.

- Registration is open to everyone and happens automatically: the tutor creates an account in the app, and nothing has to be issued by hand. `ADMIN_TOKEN` is one per server and is needed only by you, for administrator commands. If you do want to restrict tutor registration, set `TEACHER_INVITE` in the environment file and the app will ask for that code itself. For open registration, delete or comment out that line.
- Sign-in with Google (optional): create an OAuth client of type “Web application” in Google Cloud Console, add the server address to “Authorised JavaScript origins” and set `GOOGLE_CLIENT_ID=<your id>.apps.googleusercontent.com`. The “Continue with Google” button then appears in the apps by itself. Sign-in happens in the browser while the app waits for the result. A new person is asked to choose a role on that page. Such an account has no password and signs in only through Google.
- Each tutor’s data is stored separately: `data/teachers/<id>/journal.json`; accounts in `data/accounts.json`; whiteboard rooms in `data/rooms/`.
- Forgotten password: the tutor resets the password for the student and parent in the “Course: codes and members” window, and the administrator resets the tutor’s own password:

```
ADMIN_TOKEN=your_key node admin.js list
ADMIN_TOKEN=your_key node admin.js reset login
ADMIN_TOKEN=your_key node admin.js delete login
```

A reset issues a temporary password and ends all of the account’s sessions. `ADMIN_TOKEN` is now only for these commands; you do not need to enter it in the app.

## How the journal works

- Each record (student, lesson, assignment) in the app is stamped with the time of its last change. The app exchanges changes with the server once a minute and after every edit. If one record was changed in two places, the later edit wins. Deletions are synced too.
- If you have the app on several devices (a computer and later a phone), they converge through this server. The clocks on the devices must be correct.
- Student page: in the app, the student’s card has a “Live link” button. The link looks like `https://your-domain/s/<key>`, and each student has their own. You can toggle “Show lesson payments”. The “Create a new link” button disables the old one.
- The student and parents do not see notes, price, contact details or anyone else’s data: the server gives them only the schedule, reschedulings, reasons, topics and homework. Payments are shown only if you turn that on.
- The journal file on the server is `data/journal.json`. Include it in backups together with `data/rooms`.

## How the whiteboard works

- For each lesson the server creates a room with two keys: yours (the tutor’s) and the student’s. The student’s link looks like `https://your-domain/r/<room>?k=<student key>`.
- Everything that is drawn is broadcast to participants immediately. You can see each other’s cursors. The room’s whiteboard is stored on the server in the `data/rooms` folder, and your copy also stays in the app’s local file.
- You can stop the student from drawing at any time (the “Student can draw: yes/no” button).
- Images on the whiteboard are stored inside the room (data URL). The app compresses each one to 450,000 characters; the server accepts only PNG, JPEG, WebP and GIF, up to 500,000 characters per image and up to 20 MB of images per whiteboard (the `MAX_IMG_EL_BYTES` and `MAX_ROOM_IMG` limits in `server.js`). An image is sent over the network once; when it is moved, only the coordinates are sent. Because of the images, a room file in `data/rooms` can be large, so take that into account for backups.
- Rooms can be created and the journal synced only with the administrator key (`ADMIN_TOKEN`). It is entered in the app’s settings.

## Installing on a VPS (Ubuntu or Debian)

You need a domain pointing at the server’s IP address. Without a domain you cannot get HTTPS, and without it you should not send the link to students.

1. Node.js 18 or later. Check with `node -v`. If it is missing: `sudo apt install nodejs npm` (or install a recent Node following the instructions on nodejs.org).
2. Copy the `server` folder to the server as `/opt/zhurnal-board` (for example `scp -r server user@server:/tmp/` and then `sudo mv /tmp/server /opt/zhurnal-board`).
3. Install the dependencies and create the user:
   ```
   cd /opt/zhurnal-board
   sudo useradd --system --home /opt/zhurnal-board zhurnal
   sudo npm install --omit=dev
   sudo mkdir -p data && sudo chown -R zhurnal:zhurnal data
   ```
4. The administrator key:
   ```
   openssl rand -base64 24
   sudo cp .env.example /etc/zhurnal-board.env
   sudo nano /etc/zhurnal-board.env      # paste the key into ADMIN_TOKEN
   sudo chmod 600 /etc/zhurnal-board.env
   ```
5. Autostart:
   ```
   sudo cp zhurnal-board.service /etc/systemd/system/
   sudo systemctl daemon-reload
   sudo systemctl enable --now zhurnal-board
   sudo systemctl status zhurnal-board
   ```
6. HTTPS through Caddy:
   ```
   sudo apt install caddy
   sudo cp Caddyfile.example /etc/caddy/Caddyfile
   sudo nano /etc/caddy/Caddyfile        # enter your domain
   sudo systemctl reload caddy
   ```
   Open the ports: `sudo ufw allow 22 && sudo ufw allow 80 && sudo ufw allow 443 && sudo ufw enable`. Port 8080 does not need to be opened to the outside.
7. Check: `https://your-domain/health` should reply `ok`.
8. In the app: Settings, the “Server address” field (`https://your-domain`) and the administrator key. After that, every whiteboard shows a “Shared board” button. It creates a room, connects you and copies the link for the student.

## Updating and backups

- If you changed `renderer/board.js`, `renderer/live.js` or `renderer/theme.js` in the app, the student page on the server needs updating: on your computer, run `npm run sync` in the `server` folder and copy the `public` folder to the server again.
- Backup: the `/opt/zhurnal-board/data` folder (it contains `journal.json` and `rooms`). Copying it whole is enough.
- If the server lost its data or you set up a new one, connect the app to it as usual: it will send the server everything that is on your computer.
- Logs: `sudo journalctl -u zhurnal-board -f`.

## Things to bear in mind

- Undo (Ctrl+Z) undoes only your own actions and does not delete what another participant drew.
- The order of layers (“up”, “down”) is not synced between participants.
- If the connection drops, the whiteboard keeps working, and when the connection returns your new objects are sent to the server. Deletions made while offline are not applied on the server.
- The student’s link contains their key. Whoever has it can see the whiteboard. If the link ends up in the wrong hands, delete the lesson or create the room again: each lesson has its own room, and changing the server address in settings creates a new one.
- Limits: up to 20 participants in a room, up to 5,000 objects on a whiteboard, up to 2,000 rooms on a server, up to 20,000 journal records.
- Protecting the student page: the keys are long (they cannot be brute-forced), and frequent wrong attempts from one address are blocked for a minute. For this, `/etc/zhurnal-board.env` must contain the line `TRUST_PROXY=1` (it is in `.env.example`).
- The server has been checked with tests in a development environment, but this is the first time you are running it on a real VPS and in a real Electron. If something does not work, send the `journalctl` output and the error text.
