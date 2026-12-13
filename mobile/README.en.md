[Русский](README.md) · [Українська](README.uk.md) · English

# Mobile app: tutor, student and parent

A real app (Expo, React Native) for iPhone and Android. It works with the same server and the same data as the desktop app (the `server` folder in the journal project). A tutor can keep the journal on both a phone and a computer: changes show up on both.

**Tutor:** the tabs “Schedule” (the week, “Taught” and “Paid” marks with one tap, a new lesson, rescheduling and cancelling with a reason), “Students” (card, course with codes for the student and parent, members, password reset), “Payments” (outstanding amounts, “Paid”, reminder), “Homework”, handling reschedule requests and the lesson whiteboard. It works when there is an internet connection: data is fetched from the server and sent straight back.

**Student and parent:** choosing “I’m a student” or “I’m a parent”, signing in and registering, “My courses” by code from the tutor, lessons, reschedulings with reasons, homework (the student marks “I’ve handed it in”), a request to reschedule a lesson, the lesson whiteboard and the whiteboards of past lessons, changing the password. It refreshes by itself once a minute and when the app is opened, and you can also pull the list down.

## How to run it

You need Node.js. Expo package versions change often, so the project is created fresh and our files are put on top.

```
npx create-expo-app@latest tutorly-mobile --template blank
cd tutorly-mobile
npx expo install react-native-webview expo-secure-store expo-crypto expo-notifications
```

Then copy from this folder into `tutorly-mobile`, replacing existing files: `App.js`, the `src` folder and `app.json`. To run it:

```
npx expo start
```

On the iPhone, open the Expo Go app from the App Store and point the camera at the QR code (the phone and computer on the same network). That is enough for testing.

The server address (`https://tutorly.bosko.dev`) is already set in `src/config.js`, so you do not need to enter it when signing in.

### Running on Android

1. Install the **Expo Go** app from Google Play.
2. On the computer, run `npx expo start` (if the phone and computer are on different networks or Wi-Fi blocks the connection, use `npx expo start --tunnel`; you need a free expo.dev account and to sign in with `npx expo login`).
3. In Expo Go, tap **Scan QR code** and point it at the QR code. The Android system camera usually does not work for this.
4. Allow notifications when the app asks. If you refused by accident: Settings → Apps → Expo Go → Notifications.

Permanent installation without a computer: `npx eas-cli build -p android --profile preview` builds an `.apk` file in the Expo cloud for free. You can send it to a student directly, once they allow installation from unknown sources. Google Play requires a one-off developer fee (25 dollars).

## Calendar

In the tutor’s schedule there is a “List / Calendar” switch. The calendar shows a month grid with coloured dots for lessons in the cells (green: taught and paid, red: needs a mark or payment, grey: scheduled, light: cancelled). Tapping a day shows its lessons below the grid. The chosen view is remembered.

## How to hand it to students

- iPhone: you need an Apple Developer account (99 dollars a year), build with `npx eas-cli build -p ios` and distribute through TestFlight or the App Store.
- Android: `npx eas-cli build -p android` produces an .apk file, which you can send directly, or use Google Play.
- Before building, replace `com.example.tutorly` in `app.json` with your own identifier.

## What has been checked and what has not

Communication with the server has been checked on a real server: sign-in, codes, courses, homework, reschedulings, requests, syncing between two of the tutor’s devices, edit conflicts, deletion, course members. I could not run the screens themselves on a phone, so the first runs may reveal small layout flaws.
