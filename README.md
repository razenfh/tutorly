# Tutorly

A journal for private tutors: lesson schedule, payments, homework, reschedules with reasons, and a shared whiteboard. Students and parents get their own accounts and see their lessons, homework and why a lesson was moved.

[Русский](README.ru.md) · [Українська](README.uk.md) · English

The app is available in Russian, Ukrainian and British English. The language follows the system by default and can be changed in settings.

## What's inside

| Part | Folder | What it is |
| --- | --- | --- |
| Desktop app | `main.js`, `renderer/` | Electron app for Linux and Windows, used by the teacher |
| Server | `server/` | Node.js server: accounts, journal sync, shared whiteboard |
| Mobile app | `mobile/` | Expo (React Native) app for iPhone and Android: teacher, student and parent |

## Features

- **Profiles:** teachers, students and parents each fill in their own profile. Students and parents see the teacher’s; the teacher sees those of course members. Needs a server account.
- **Teacher:** weekly schedule, "done" and "paid" marks, reschedule or cancel with a reason, debts and payment reminders, homework with statuses, per-lesson whiteboard.
- **Payments by amount:** on the "Payments" tab enter the sum a student paid and the app works out how many lessons it covers (done lessons first, oldest first, each at its own price). The remainder is kept as a prepayment and can be applied to later lessons with one tap.
- **Feedback:** a button in the header (desktop), in the teacher's mobile header and in settings opens Telegram or e-mail to the developer; it is also reachable from the sign-in screen and the student/parent view.
- **Courses, Classroom-style:** one course is one student. The teacher gives the student and the parent a join code; they register and see the course.
- **Student:** lessons, reschedules with reasons, homework (can mark "done"), requests to move a lesson, the lesson board and boards of past lessons.
- **Parent:** the same view, read-only.
- **Reschedule requests:** a student or parent asks to move a lesson; the teacher accepts with one tap or declines with a reply.
- **Whiteboard:** infinite canvas with Miro-style hotkeys, saved per lesson, real-time collaboration, PNG export. Images can be added with the "Image" button (or `I`), pasted with Ctrl+V (e.g. a screenshot) or dropped onto the board; they are downscaled to 1600 px and compressed automatically.
- The tutor journal queues offline edits. The server checks record versions. Clients merge independent fields and ask you to resolve conflicting changes.
- **Works offline on one computer:** the desktop app can run without a server, with data in a single local file.

## Quick start

### 1. Server

Requires Node.js 24 or newer.

```
cd server
npm ci
ADMIN_TOKEN=$(openssl rand -base64 24) npm start
```

For a VPS setup (systemd, Caddy, HTTPS), accounts, roles and the admin CLI, see [`server/README.md`](server/README.md) (Russian, [Ukrainian](server/README.uk.md), [English](server/README.en.md)).

### 2. Desktop app

```
npm ci
npm start
```


Build an installer with `npm run dist` (AppImage on Linux, `.exe` on Windows).

On first launch choose a role (student, parent or teacher) and enter the server address, or pick "work only on this computer". To pre-fill the address, set it in `renderer/config.js`.

### 3. Mobile app

See [`mobile/README.md`](mobile/README.md) (Russian, [Ukrainian](mobile/README.uk.md), [English](mobile/README.en.md)). In short:

```
cd mobile
npm ci
npm start
```

## Accounts and security

- Registration by login and password, no email. A forgotten password is reset by the teacher (for students and parents) or by the server admin (`node server/admin.js reset <login>`).
- Passwords are hashed with scrypt, session tokens are stored hashed. Each teacher's data is stored separately.
- Set `TEACHER_INVITE` on the server to restrict who can register as a teacher.
- Parents have read-only access. Notes, prices and contacts are never sent to students or parents.

## Status

[Setup, migrations, verification and limitations (Russian)](docs/modernization.md)

## License

No license has been chosen yet. All rights reserved by the author until one is added.
