[Русский](README.md) · [Українська](README.uk.md) · English

# Mobile app: tutor, student and parent

A real app (Expo, React Native) for iPhone and Android. It works with the same server and the same data as the desktop app (the `server` folder in the journal project). A tutor can keep the journal on both a phone and a computer: changes show up on both.

**Tutor:** the tabs “Schedule” (the week, “Taught” and “Paid” marks with one tap, a new lesson, rescheduling and cancelling with a reason), “Students” (card, course with codes for the student and parent, members, password reset), “Payments” (outstanding amounts, “Paid”, reminder), “Homework”, handling reschedule requests and the lesson whiteboard.

**Student and parent:** choosing “I’m a student” or “I’m a parent”, signing in and registering, “My courses” by code from the tutor, lessons, reschedulings with reasons, homework (the student marks “I’ve handed it in”), a request to reschedule a lesson, the lesson whiteboard and the whiteboards of past lessons, changing the password. It refreshes by itself once a minute and when the app is opened, and you can also pull the list down.

The tutor journal queues offline edits. The server checks record versions. Clients merge independent fields and ask you to resolve conflicting changes.

The app encrypts the journal and its offline queue on the device. Students and parents can read saved courses offline for up to 24 hours in the same session. Changes and live boards require a connection. Finish syncing before reinstalling to avoid losing local edits.

## How to run it

Use Node.js 24. Set your HTTPS endpoint in `src/config.js`. Run these commands in `mobile`.

```
npm ci
npm start
```

Sign-in with Google returns to the app through a `tutorly://` link, so it works only in your own build. The button is hidden in Expo Go.

Push testing requires an Expo project, platform credentials and a native build on a device. Replace the `com.example.tutorly` identifiers in `app.json`. Use TestFlight, the App Store or Google Play for distribution.

## Calendar

Switch between List and Calendar in the tutor’s schedule. In the black theme, a white dot means a lesson was taught and paid for. An outlined square means the attendance record or payment needs attention. A grey dot marks a scheduled lesson and a short dash marks a cancellation. Tap a day to see its lessons. The app remembers your choice.

[Setup, migrations, verification and limitations (Russian)](../docs/modernization.md)
