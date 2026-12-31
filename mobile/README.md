# Joyous Employee for Android

This hybrid Android app uses the employee-only Next.js page at `/employee` for face attendance, leave, overtime and the inbox. Native Android code handles camera and location permissions, file selection, foreground shift sharing, radio and battery readings, and phone notifications. The server uses the existing Auth.js session, HRM authorization, Prisma database and face service. No database credentials or face templates are bundled in the APK.

## Phone sync on trusted Wi-Fi

Run **run.bat**. Transfer **mobile/app/build/outputs/apk/debug/app-debug.apk** from the PC to your phone using Quick Share or Bluetooth and install it. Keep Joyous running and connect both devices to the same trusted network.

1. Sign in as an administrator at http://localhost:3000 on the PC. Open **Phone sync** in the header, select the local network address and choose **Start sync**. If Windows asks, allow access on private networks only.
2. In Joyous Employee, tap **Change PC**, type the displayed IP address and tap **Connect**. Enter the six-digit pairing code, then sign in with your employee account.
3. For admin access select **Same Wi-Fi → Generate admin code**, enter the one-time six-digit code within five minutes, then sign in with your admin account. Pairing replaces the previous Wi-Fi admin pairing. Development mode also offers **Demo admin** after admin pairing. Keep this code private. The employee code cannot authorize an admin login. Sign out and stop sync before handing a phone to someone else.
4. The app remembers the address. If it changes, use **Change PC** again. **Stop sync** disconnects Wi-Fi clients. Starting a new session after stopping or restarting Joyous requires a fresh code.
5. Changing servers signs you out and stops background services.

## Mobile data or a different Wi-Fi network

For temporary testing on this Windows PC, use **run.bat**. The local launcher expects the official Cloudflare client at `%LOCALAPPDATA%\Joyous\PhoneSync\cloudflared.exe`. The demo launcher does not offer internet access.

1. On the PC open **Phone sync → Mobile data → Start mobile data sync**. Cloudflare handles HTTPS traffic, including credentials and HR data. Use test accounts and test data.
2. Copy the entire HTTPS link to the phone. In **Change PC**, paste the link and connect. For an employee, enter the ten-digit employee code and sign in. Employee codes expire after ten minutes or one use. For an administrator, select **Generate admin code** on the PC and enter the twelve-digit code on the phone within five minutes. Sign in with your admin credentials. If you already paired as an employee, sign out and tap **Switch to admin sign-in**. Keep codes private. Only the most recently paired admin phone retains access. Stop mobile data sync before handing your phone to another person.
3. Keep the PC online. Allow a moment for a new link to become reachable. Stop mobile data sync to disconnect all remote phones. Generating a new code does not disconnect paired phones.
4. The link lasts up to eight hours. After a restart or timeout, start again and replace the saved URL. Quick Tunnels are temporary and unsuitable for permanent deployment. Never expose the dashboard, database or Wi-Fi port directly.

Wi-Fi sync listens on TCP 8768 on the selected interface. Keep this port off the public internet. The debug build and Wi-Fi listener require Windows Python with cryptography under the same Windows account. The APK includes the public certificate. Protect the issuer files under %LOCALAPPDATA%\Joyous\PhoneSync. If they are replaced, rebuild and reinstall the APK.

## CRM editors

Pair with an employee code over Wi-Fi or mobile data and sign in with your main company account. Tap **Open CRM** on the employee screen. Editors without an employee profile go directly to CRM. Open the navigation menu and choose **Switch company**. The picker appears when another company is available. You can return to the main company there and open **Employee app** from the menu for self-service.

Only active CRM editors with Edit or Full permission can use this route. Each additional company requires its own grant and an active linked account. Employee pairing does not open the admin dashboard or company management. Restart phone sync after updating the server to load the new relay rules.

## Admin dashboard

Admin pairing and an authenticated admin account open the same dashboard as the web portal. Use the bottom navigation or menu for Dashboard, CRM, Manufacturing, HRM, Account and Settings, subject to your permissions. **Quick HRM** opens the phone attendance, leave, overtime, alerts and tracking view. Tap **Dashboard** there to return. Phone sync controls remain on the PC. Install Android build 1.6 or later for image/PDF selection in the web modules and camera and GPS support on HRM pages.

## Company and pay access

- An admin paired with an admin code can open the menu and use **Switch company** for companies granted to the account. Confirm the company shown in the header before opening **HRM → Payroll**. Switching reloads the workspace and clears unsaved edits.
- For an employee account local to another company, sign out and enter its **Company code** before signing in. Leave the code blank for the main login.
- **Pay → Payslips** shows the signed-in employee's released payslips. Tap a period to see the breakdown and **Save payslip PDF**. **Pay → Commissions** shows that employee's commission statements. External agents use private statement codes on the portal. Their payments are recorded separately from payroll.
- Install Android build 1.8 or later to save payroll files. Android asks where to save each file. The file remains there after you switch companies or sign out. Use a private storage location and remove unneeded copies from shared devices.

## Optional local test

Use Android 11 or later with a current Android System WebView. Start the existing portal on port 3000 and its database. Check that the face service and model required by the HRM attendance page are available on the server. The APK uses the same pre-existing employee account and enrollment. Development servers offer one-tap Sales and Plant employee demo logins. These accounts use the connected database.

The debug build uses localhost via USB port forwarding. Use test accounts only. On Windows, connect one phone by USB and run **Connect-phone.cmd** from this directory. The helper checks the portal, installs the APK and forwards port 3000. Keep the PC and portal running and leave the USB cable connected. Mobile data alone cannot access a PC-only portal.

Choose **Local test** in the debug app to use port forwarding. To change to a hosted portal later, open **Server settings** on the connection error screen and enter the administrator-provided HTTPS origin. The debug app checks the health endpoint before saving it. Switching servers signs out the local session and stops background services. Production builds use the fixed HTTPS origin supplied at build time.

Alternatively, from the project root in PowerShell with a single authorized Android device or emulator connected, run

```powershell
$adb = "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe"
& $adb reverse tcp:3000 tcp:3000
& $adb install -r mobile/app/build/outputs/apk/debug/app-debug.apk
```

Open **Joyous Employee**. Repeat the reverse command after reconnecting USB. A browser preview at http://localhost:3000/employee shows the web screens only.

## Build

Open the mobile directory in Android Studio or set JAVA_HOME to a compatible JDK and ANDROID_HOME to your Android SDK with platform 36 and build tools 36.0.0. From this directory run

```powershell
.\gradlew.bat assembleDebug lintDebug
```

For a clean local emulator with port forwarding already configured, run the integration check from the mobile directory. This test enables and then disables the test app's alert schedule.

```powershell
.\gradlew.bat assembleDebugAndroidTest
& $adb install -r app/build/outputs/apk/debug/app-debug.apk
& $adb install -r app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
& $adb shell am instrument -w in.joyous.employee.debug.test/in.joyous.employee.PortalSmoke
```

## Employee workflow

- In Attendance, accept the relevant consent terms and complete face enrollment if required. Allow camera and precise location when punching. The same face worker checks liveness and matching. Test with an enrolled employee at an authorized location.
- After check-in, choose **Share for this shift** and confirm. HR must have enabled tracking for the employee. Android needs precise location and notifications. A visible foreground service polls the server before each reading and sends a fresh position approximately once a minute plus acquisition time. Missing GPS or network can delay updates. Stop from the app or notification. Checkout, revoked consent, session changes and expiry block new writes. The service checks again on the next cycle. After force-stop or reboot a new manual start is required.
- Working hours follow the recorded shift in IST, including overnight schedules. With no shift, the fallback is eight hours from check-in. Approved planned overtime extends the cutoff. The existing 24-hour maximum applies. Verify the fallback against company practice.
- HRM Live Tracking shows the latest battery and cellular readings. Serving cell ID, area, operator code and signal depend on radio support, network and Android permissions. They do not locate a physical tower. No location history is queued offline by the Android service.
- Leave and overtime decisions appear in Alerts. Choose **Enable phone alerts** to schedule periodic checks for new unread items. Android controls timing, typically 15 minutes or longer. Alerts are generic on the lock screen. Re-enable after sign-out or reboot.

## Deployment

Deploy the updated backend and employee page on a trusted HTTPS host, configure AUTH_URL to match, and use a production database with demo accounts disabled. Keep server secrets on the server. Build with the real portal origin, for example

```powershell
.\gradlew.bat assembleRelease "-Pportal=https://portal.example.com"
```

Sign the release with the organization's private Android signing key through Android Studio or the release pipeline. Release builds require HTTPS. Before distribution, test on physical devices with real camera, location and cellular hardware, screen locked during an active shift, revoked permissions, checkout, and leave and overtime decisions. Review any custom attendance privacy wording and model licensing before rollout.
