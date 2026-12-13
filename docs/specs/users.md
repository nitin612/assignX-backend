# Users (my account) spec

Status: Approved
Owner (PM): jaspreet
Last updated: 2026-12-14
Requirement source: Documented from code at commit 828bb41, plus the fixes on branch fix/users-account-bugs (commit 97636f5). No Jira tickets.

## Summary

Any signed-in person can manage their own account: see their profile, edit their personal details and profile photo link, change their password, and see and sign out their signed-in devices. Clients can also keep company and GST details and choose which notifications they want. Everything works only on the signed-in person's own account; nobody can view or edit another person's account through this feature.

## 1. Users and permissions

1.1 Every action in this feature requires the person to be signed in. A request without a valid sign-in is refused with "not signed in".
1.2 A person whose account is suspended or removed is refused with "not signed in", even with a valid sign-in.
1.3 A sign-in from a device session that has been signed out or has expired is refused with "not signed in" on the next request. This applies to the app, the chat connection, and quick project creation (which treats the person as a guest instead).
1.4 Every action applies only to the signed-in person's own account. There is no way to name another person's account.
1.5 Every role can view their profile, edit their personal details and photo, change their password, and manage their signed-in devices.
1.6 Only clients (and founders, who can use everything) can view or change company details and notification choices. Anyone else gets "access denied".
1.7 A person can only see and sign out their own device sessions. Naming a session that belongs to someone else gives "session not found".
1.8 Each person (or connection) can make at most 100 requests per minute across the whole app, shared with all other features. Past that, requests are refused with "too many requests".

## 2. My profile

2.1 A person can view their profile: their account details, their client profile if they have one, and their doer profile if they have one.
2.2 The profile includes a display name: the full name if set, otherwise first and last name joined, otherwise the email address.
2.3 The profile never includes the password, the two-step sign-in secret or backup codes, a doer's payout bank details, or a doer's PAN record.
2.4 Every person's profile shows the same fixed placeholder values: client tier "ENTERPRISE", 4 active supervisors, and account manager "Arjun Mehta", Senior Domain Lead, arjun.mehta@assignx.com, +91 98200 12345. These are not real data. (Kept for now by PM decision, see Q2.)

When things go wrong:

2.5 If the account no longer exists, the person gets "user not found".

## 3. Personal details

3.1 A person can change any of: first name, last name, full name, phone number, job title, department, and time zone. Every field is optional; fields not sent stay as they were.
3.2 First name, last name, full name, job title and department are text of at most 100 characters.
3.3 The phone number must be in international form: "+", country code and number, 8 to 15 digits in total. Spaces, dashes, dots and brackets are removed before checking and saving, so "+91 98200-55112" is saved as "+919820055112".
3.4 Two phone fields are accepted ("phone" and "phoneE164"), with the same rule. If both are sent, "phoneE164" is saved.
3.5 The time zone must start with a real time zone name, such as "Asia/Kolkata". A label after it is allowed, so "Asia/Kolkata (IST +5:30)" is accepted.
3.6 If a full name is sent, it is saved as sent.
3.7 If no full name is sent but a first or last name is, the full name is rebuilt from the new first and last name (using the saved value for whichever one was not sent).
3.8 If the rebuilt full name would be empty, the saved full name is kept.
3.9 Email address, role and account status cannot be changed here. Sending any field not listed in 3.1 is refused with "bad request" naming the field.
3.10 On success the person gets a confirmation message and their updated account details, without the secrets listed in 2.3.
3.11 Sending no fields at all succeeds and changes nothing.

When things go wrong:

3.12 If the phone number is not in international form, the person gets "phone must be an international number starting with + and country code".
3.13 If the time zone is not a real time zone, the person gets "timezone must start with a valid time zone".
3.14 If a text field is too long or not text, the person gets "bad request" naming the field.
3.15 If the phone number is already used by another account, the person gets "a record with this value already exists" (conflict).
3.16 If the account no longer exists, the person gets "user not found".

## 4. Profile photo

4.1 A person sets their profile photo by sending the web address of an image hosted elsewhere. This feature does not upload or store image files.
4.2 The address is required, must start with http:// or https://, and is at most 2048 characters. It is not checked that it points to an image or that it loads.
4.3 On success the person gets a confirmation message and the saved address.

When things go wrong:

4.4 If the address is missing, too long, or not a full http(s) address, the person gets "avatarUrl must be a valid URL".
4.5 If the account no longer exists, the person gets "record not found".

## 5. Password

5.1 A person can change their password by sending their current password and a new password.
5.2 The current password is required. The new password must be at least 8 characters. No other strength rule applies, and the new password may be the same as the old one. (Kept for now by PM decision.)
5.3 The password is changed only if the current password matches the saved one.
5.4 When the password changes, every other device session of that person is signed out at once. The device that made the change stays signed in. If that device cannot be identified (a sign-in from before this rule existed), all sessions are signed out.
5.5 On success the person gets "Password updated successfully." and how many other devices were signed out.

When things go wrong:

5.6 If the current password is wrong, the person gets "Current password does not match." (bad request). Nothing changes and no device is signed out.
5.7 If the new password is shorter than 8 characters, the person gets "New password must be at least 8 characters long".

## 6. Company details (clients)

6.1 A client can view their company details: company name, GST number, registered address, city, country, website and currency.
6.2 When a detail has never been set, the view shows an empty value, except country, which shows "India", and currency, which shows "INR (₹)".
6.3 A client can change any of the seven company details. Every field is optional; fields not sent stay as they were.
6.4 Company name is at most 200 characters; registered address at most 500; city and country at most 100; currency at most 20.
6.5 The GST number must be a valid 15-character GSTIN. It is accepted in any letter case and saved in upper case.
6.6 The website must be a web address, with or without http:// or https://. Other kinds of address are refused.
6.7 If the client has no client profile yet, saving company details creates one, with a new referral code of the form "AX-" followed by 6 letters or digits. Country defaults to "India" and currency to "INR" when not sent, so a new profile saved without a currency then shows "INR", not "INR (₹)". (Kept for now by PM decision.)
6.8 On success the client gets a confirmation message and the saved company details.

When things go wrong:

6.9 If the GST number is not valid, the client gets "gstNumber must be a valid 15-character GSTIN".
6.10 If the website is not a valid web address, the client gets "website must be a valid http(s) web address".
6.11 If a field is too long, not text, or unknown, the client gets "bad request" naming the field.

## 7. Signed-in devices

7.1 A person can list their device sessions. Only sessions that are not signed out and not expired are listed, newest first.
7.2 Each listed session shows when it started and when it expires, plus a device and a location. Because sign-in does not record them, these always show "Chrome on Windows 11" and "Mumbai, India". (Kept for now.)
7.3 The session the request was made from is marked as the current one. No other session is marked current.
7.4 A person can sign out one of their active sessions by naming it. From the next request, any sign-in from that session is refused (see 1.3), and it can no longer be renewed.
7.5 On success the person gets "Session revoked successfully".

When things go wrong:

7.6 If the named session does not exist, belongs to someone else, is already signed out, or has expired, the person gets "session not found".
7.7 If the session id is not in the right format, the person gets "bad request".

## 8. Notification choices (clients)

8.1 A client can view seven notification choices. When not set, they show: milestone updates on, supervisor messages on, payments and invoices on, weekly digest off, email on, push off, WhatsApp on.
8.2 A client can change any of the seven choices. Each must be true or false; choices not sent stay as they were.
8.3 If the client has no client profile yet, saving choices creates one, with a new referral code as in 6.7, and default company values.
8.4 On success the client gets a confirmation message and all seven saved choices.
8.5 No other part of the product reads these choices yet: saving them does not change which notifications the client receives. (Kept for now by PM decision.)

When things go wrong:

8.6 If a choice is not true or false, or an unknown choice is sent, the client gets "bad request" naming the field.

## 9. Data

9.1 Personal details, the profile photo address and the password are stored on the person's account. The password is stored only in scrambled (hashed) form.
9.2 Company details and notification choices are stored on the client profile, which is created the first time either is saved.
9.3 A phone number can belong to only one account.
9.4 Each client profile has a referral code that is unique across all profiles.
9.5 Each device session is stored with its start time and expiry. Signing out marks the session as signed out; it is not deleted.
9.6 Nothing in this feature deletes data. When an account is deleted from the database, its client profile, doer profile and sessions are deleted with it.

## Assumptions

- A2. The app uploads the photo elsewhere first, and this feature only saves its link. (affects 4.1, 4.2)
- A3. "phoneE164" is the preferred phone field and "phone" is kept for older screens. (affects 3.4)

## Out of scope

- Changing email address.
- Deleting or deactivating your own account, or exporting your data.
- Uploading a photo file.
- Viewing or editing another person's account (no admin user management here).
- Signing out all other devices in one step (only as part of a password change).
- Turning two-step sign-in on or off (that lives in sign-in).
- Recording which device or place a session came from.
- Doer-specific settings (payout details, skills, availability).

## Open questions

- Q1. [non-blocking] Should the time zone be limited to a fixed list of choices in the app?
- Q2. [non-blocking] When do we replace the placeholder tier, supervisor count and account manager (2.4), the placeholder device and location (7.2), and make notifications respect the saved choices (8.5)?

## Changelog

| Date | What changed | Ticket |
|------|--------------|--------|
| 2026-12-14 | First version, documented from existing code (includes fixes on fix/users-account-bugs) | — |
