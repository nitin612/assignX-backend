# Task drafts spec

Status: Approved
Owner (PM): jaspreet
Last updated: 2026-12-24
Requirement source: jaspreet's messages of 2026-12-22, PRD v1.0 sections 8.1 to 8.8 and 18.2, and the new task form in the client app (main at 76ab2bc)

## Summary

A visitor can fill in the new task form without an account, and the backend saves their answers and files as a draft. If they leave before finishing and come back in the same browser within 7 days, they continue where they stopped. On the last steps they give their contact details and confirm their email with a code, which creates their account, and the draft becomes their task. Signed-in clients use the same drafts and skip the account steps.

## 1. Users and permissions

1.1 A visitor who is not signed in can start, see, change and delete their own draft, and add files to it.
1.2 A signed-in client can do the same, and can also turn their draft into a task.
1.3 A visitor who is not signed in cannot turn a draft into a task. The request is refused with "not signed in" and the draft stays as it was.
1.4 A signed-in person who is not a client (or a founder, who can use everything) is refused with "access denied" on every draft action.
1.5 Nobody can see, change, submit or delete another person's draft or its files, and this includes staff. The answer is "draft not found", the same as for a draft that does not exist.

## 2. Recognising the same person

2.1 When a visitor starts a draft, their browser receives a secret draft key in a cookie. The key is at least 32 random bytes, and page scripts cannot read it.
2.2 A visitor's draft opens only in the browser that holds its key. A name, email, phone number or network address never opens a draft.
2.3 The key stays in the browser for 7 days after the last change to the draft. Closing the tab or the browser does not remove it.
2.4 The backend stores the key only in a form that cannot be turned back into the key.
2.5 When a signed-in client opens, changes or submits the draft held by their browser, the draft becomes linked to their account.
2.6 A draft linked to an account opens only for that signed-in client, on any device. The browser key alone no longer opens it.
2.7 Each browser, and each client account, has at most one unfinished draft.
2.8 If a client's account already has an unfinished draft when another one is linked to it, the draft that was changed most recently is kept, and the other one is deleted with its files.

When things go wrong:

2.9 If the visitor uses another browser or device, uses a private window, or clears their cookies, they are treated as a new visitor with no draft.
2.10 If the browser sends a key that matches no draft, the answer is the same as having no draft.

## 3. Saving and resuming

3.1 A draft can be started with a description, a category, or both. A description must contain at least one character that is not a space.
3.2 Starting a new draft while an unfinished one exists deletes the old draft and its files.
3.3 A person can ask for their current draft without naming it. They receive every saved answer, the list of files, the step they reached and the time of the last change, or an answer saying there is no draft.
3.4 A change can include any one or more of the fields in section 4. Fields that are not sent stay as they were, and a field sent as empty is cleared.
3.5 The step is a whole number from 1 to 6: 1 Category, 2 Questions, 3 Timing, 4 Review, 5 Your details, 6 Verify email.
3.6 A visitor's draft saved at step 6 is returned at step 5, because the contact details must be entered again (see 7.3). A signed-in client's draft saved at step 5 or 6 is returned at step 4.
3.7 Changing the category clears the answers to the old category's questions. The description, the extra notes, the files, the timing and the urgency are kept.
3.8 While saving, missing required answers are accepted. Only these are checked: each value must be of the right kind (see 5.7), the category and the chosen options must be on the lists in sections 4 and 5, the question must belong to the draft's category, and text must not be longer than its limit.
3.9 A person can delete their draft. Its answers and files are deleted at once, and the browser's key stops working.

When things go wrong:

3.10 If any field in a change fails a check, nothing from that change is saved, and the answer names each wrong field and why.
3.11 If two tabs change the same field, the last change saved wins. Changes to different fields are both kept.
3.12 If the backend cannot save a change, it answers with an error and the last saved version stays as it was.
3.13 Changing or deleting a draft that has already become a task is refused with "this draft has already been submitted".
3.14 One network address can start at most 20 drafts per hour. Past that, the request is refused with "too many requests".

## 4. Form fields

4.1 The draft holds every field of steps 1 to 4 of the form:

| Field | Required to submit | Rule |
|---|---|---|
| Category | Yes | One of the 8 categories in section 5 |
| Description | Yes | 30 to 3,000 characters; 50 to 3,000 for "Something Else" |
| Category answers | As marked in section 5 | See section 5 |
| Anything else we should know | No | At most 1,000 characters |
| Files | No | See section 6 |
| When do you need it | Yes | No fixed deadline, Within 24 hours, 2 to 3 days, Within a week, or Custom date. Starts as "No fixed deadline". |
| Custom date | Only for "Custom date" | A real calendar date, not in the past when submitted |
| Urgency | Yes | Standard, Express or Urgent. Starts as "Standard". |
| Agreement to the Terms of Service and Refund Policy | Yes | Must be ticked |

4.2 Lengths are counted after removing spaces at the start and end.
4.3 When the agreement is ticked, the draft stores the time and the versions of the Terms of Service and Refund Policy that the form sends. Unticking it removes them.
4.4 No answer from the backend shows a price or surcharge for an urgency choice.

When things go wrong:

4.5 A custom date counts as past only when that day has ended everywhere in the world.

## 5. Category questions

5.1 The questions, options and required marks are the ones the form shows today:

| Category | Question | Type | Required |
|---|---|---|---|
| Writing & Content | What kind of writing | One of: Blog or article, Website copy, Ad or sales copy, Script, Ghostwriting, Product descriptions, Technical documentation, Editing or proofreading, Other | Yes |
| | Approximate word count | Number | No |
| | Who is the audience | Text, 300 | Yes |
| | Tone | One of: Formal, Conversational, Technical, Persuasive, Playful, Not sure | Yes |
| | Do you have a brand voice guide | Yes / No | No |
| | Keywords or SEO targets | Text, 300 | No |
| | Do you need this in a specific format | One of: Google Doc, Word, Markdown, Direct to CMS, Not fussed | No |
| Design | What are we designing | One of: Logo, Full brand identity, Social media graphics, Website or app UI, Print material, Packaging, Presentation, Illustration, Other | Yes |
| | How many deliverables | Number | Yes |
| | Dimensions or format needed | Text, 300 | No |
| | Do you have brand assets | One of: Full brand guide, Logo only, Colours only, Nothing yet | Yes |
| | Any styles or references you like | Text, 1,000 | No |
| | Do you need editable source files | Yes / No / Not sure | Yes |
| | Output formats required | Any of: PNG, JPG, SVG, PDF, Figma, AI, PSD, Not sure | No |
| Creative & Media | What kind of media work | One of: Video editing, Motion graphics, Audio or podcast editing, Photo retouching, Social media video, Subtitles, Other | Yes |
| | Do you have the raw footage or audio | One of: Yes; No, we need to source it | Yes |
| | Link to the raw footage or audio (shown after "Yes") | Text, 2,000 | No |
| | Approximate final length | Text, 200 | No |
| | Aspect ratio or platform | Any of: 16:9, 9:16, 1:1, YouTube, Instagram, TikTok, LinkedIn, Other | No |
| | Do you need music or stock footage sourced | Yes / No / Not sure | Yes |
| | Any reference videos | Text, 400 | No |
| IT & Software | What kind of work | One of: New website, New app, New feature, Bug fix, Integration, Script or automation, Database work, QA and testing, Other | Yes |
| | Is there an existing codebase | Yes / No | Yes |
| | Tech stack if known | Text, 300 | No |
| | Repository or documentation link | Link | No |
| | Will access to your systems be required | Yes / No / Not sure | Yes |
| | Where should this be deployed | Text, 300 | No |
| AI Agents & Automations | What do you want automated or built | Text, 1,500 | Yes |
| | What tools does this need to connect to | Text, 300 | No |
| | Do you have accounts and API access for those tools | Yes / No / Not sure | Yes |
| | Roughly how often will this run | One of: Continuously, Daily, Weekly, On demand, Not sure | No |
| | Who will use or maintain it | One of: Just me, My team, Our customers, Not sure | No |
| | Do you need documentation or handover training | Yes / No | No |
| Marketing | What do you need help with | Any of: SEO, Paid advertising, Social media, Email marketing, Content strategy, Brand strategy, Influencer marketing, Other | Yes |
| | What is the goal | One of: More traffic, More leads, More sales, Brand awareness, Launch a product, Other | Yes |
| | Website or brand link | Link | No |
| | Who are you trying to reach | Text, 300 | Yes |
| | Is this a one-off or ongoing | One of: One-off, Ongoing, Not sure | Yes |
| | Do you have existing analytics or ad accounts | Yes / No | No |
| | Any competitors we should look at | Text, 300 | No |
| Research & Business | What kind of work | One of: Market research, Competitor analysis, Business plan, Financial model, Data analysis, Pitch deck, Report, Other | Yes |
| | What decision will this inform | Text, 300 | Yes |
| | Industry or market | Text, 250 | Yes |
| | Geographic scope | Text, 200 | No |
| | Output format | One of: Report, Presentation, Spreadsheet, Written summary, Other | Yes |
| | Do you have existing data to work from | Yes / No | No |
| Something Else | (no extra questions) | | |

5.2 "Text, 300" means text of at most 300 characters.
5.3 "Number" means a number from 1 to 1,000,000. The format is checked when the draft is submitted.
5.4 "Link" means a web address starting with http:// or https://, at most 2,000 characters. The format is checked when the draft is submitted.
5.5 A required "Any of" question needs at least one option.
5.6 The backend accepts the same category and question names that the form uses in its code, so the frontend sends its answers without translating them.
5.7 Each field accepts only its own kind of value: text fields and "One of" questions take one piece of text, "Any of" questions take a list of texts without repeats, "Number" questions take a number or the same number written as text (the form sends "1200"), the agreement takes true or false, and the custom date takes a date written as YYYY-MM-DD.

When things go wrong:

5.8 An answer to a question that does not belong to the draft's category is refused, and the answer names that question.
5.9 A value of the wrong kind, such as a list where text is expected, or a field that is not in this spec, is refused, and the answer names that field.

## 6. Files

6.1 A person can add files to their draft before they sign in, at any step.
6.2 A draft holds at most 8 files, each at most 25 MB and together at most 100 MB.
6.3 These file types are accepted: pdf, doc, docx, txt, md, rtf, csv, xls, xlsx, ppt, pptx, png, jpg, jpeg, webp, gif, svg, fig, sketch, ai, psd, mp4, mov, webm, mp3, wav, m4a, aac, zip, json, yaml, yml.
6.4 The list of files shows each file's name, type, size and the time it was added.
6.5 A person can download or remove a file on their own draft. A removed file is deleted from storage.
6.6 Files are private. A file has no public address, and any link that opens one stops working within 15 minutes.
6.7 Files are always downloaded, never opened as a page from the backend's address.
6.8 A file name longer than 200 characters is shortened to 200, keeping its file type.

When things go wrong:

6.9 A file that breaks a limit or has a type not on the list is refused with the reason. The files already on the draft are kept.
6.10 An empty file, or a web page or program file renamed to an accepted type, is refused as "not a supported file type".
6.11 If storage is not working, the upload is refused with "could not save the file, please try again", and the file does not appear on the draft.
6.12 If two uploads at the same moment would together break a limit, only the ones that fit are kept.
6.13 One network address can upload at most 60 files per hour. Past that, uploads are refused with "too many requests".

## 7. Contact details and turning the draft into a task

7.1 A visitor finishes in this order: they enter their contact details, receive a 6-digit code, confirm the code, their account is created, and the draft is submitted. The code and the account use the existing sign-in and sign-up, which already hold every field of the "Your details" step.
7.2 If the confirmed email already has a client account, the visitor is signed in to that account, no new account is created, and the draft is submitted under it.
7.3 Contact details (name, email, phone, "Not on WhatsApp", date of birth, "You are", business name, "How did you hear about us") are never saved on the draft. They are saved only when the account is created.
7.4 A signed-in client submits from the Review step, with no contact details and no code.
7.5 Submitting checks every rule in sections 4 and 5, including required fields.
7.6 A submitted draft becomes one task that belongs to the client, with the status "Awaiting quote".
7.7 The task keeps every draft field separately: category (all 8, including Research & Business), description, category answers, extra notes, files, timing choice, urgency, and the agreement with its time and versions.
7.8 The task's title is the first sentence of the description if it has 4 to 80 characters. A longer sentence is cut to 77 characters plus "...". A shorter one gives "<Category> task".
7.9 The task's deadline is an exact moment, worked out in the client's time zone (7.21): exactly 24 hours after submission for "Within 24 hours"; the end (23:59:59) of the client's day 3 days after the submission day for "2 to 3 days", and 7 days after it for "Within a week"; the end of the chosen day in the client's time zone for "Custom date"; and none for "No fixed deadline". Everyone sees that moment in their own time zone. The task also keeps the deadline's date as the client sees it.
7.10 A new task has no supervisor, budget, price, milestones or phases. These are not invented from the draft.
7.11 The client gets the in-app notification "Work request received", and the task's chat opens with "Task submitted", as today.
7.12 The answer to a submission contains the task's id, code, title, status, the fields in 7.7, and the deadline (its moment, its date as the client sees it, and the client's time zone). It contains no supervisor details and no internal cost or margin.
7.13 After submission, the task's files open for the people who can open the task itself, with the same rules as 6.6 and 6.7.
7.14 After submission, the person has no unfinished draft and can start a new one.
7.21 The client's time zone is the one their browser reports when they submit, such as America/New_York. The client never types it.

When things go wrong:

7.15 If something is missing or wrong, no task is created, the draft stays, and the answer names every field to fix.
7.16 If the same draft is submitted more than once, including twice at the same moment, only one task is created. The later answers return that same task.
7.17 If the task cannot be created after the account was made, the draft and the account are both kept, and the client can submit again without a new code.
7.18 If the email or phone belongs to a doer or staff account, no account and no task are created, and the message is "This email is already registered on our expert platform. Please use a different email, or contact support if you think this is a mistake." The draft stays.
7.19 If the visitor is under 18, no account and no task are created, and the message is "You must be 18 or over to use AssignX." The draft stays.
7.20 If the chat line or the notification fails, the task is still created.
7.22 If the browser sends no time zone, or one that does not exist, India time is used and the submission still goes ahead.

## 8. Data

8.1 A draft stores the fields in 4.1, the step, its files, when it was started and last changed, and the account it is linked to, if any.
8.2 A draft that was not submitted is deleted with its files 7 days after its last change. The clean-up runs at least once a day.
8.3 Saving a field, or adding or removing a file, counts as a change. Opening the draft does not.
8.4 After submission, the answers and files belong to the task. The draft record is kept for 7 days only so that a repeated submission finds its task, and is then deleted.
8.5 When a client account is marked as deleted, the next daily clean-up deletes its unfinished draft and files. (Accounts are not removed from the database today, because the audit history cannot be changed.)
8.6 These are never written to the logs: the draft key, the description, the answers, the notes, file names and file contents.
8.7 Logs record the draft's id, the action, the time and whether it worked.

When things go wrong:

8.8 If the clean-up fails for one draft, it continues with the others and tries that one again on the next run.

## Assumptions

- A1. A person has one unfinished draft at a time, and starting a new one deletes the old one. The form already works this way in the browser. (affects 2.7, 2.8, 3.2)
- A2. Contact details are not saved on the draft, so someone who leaves at "Your details" types them again. This avoids storing personal data of people who never signed up. (affects 3.6, 7.3)
- A3. The code, the sign-up and the submission stay three separate requests, because the form already works in that order. The PRD describes one request that does all of it. (affects 7.1, 7.17)
- A4. A repeated submission is recognised by the draft itself, so the PRD's separate idempotency key is not needed. (affects 7.16)
- A5. New tasks start as "Awaiting quote", as in the PRD. Today's task API uses "Under review". The client app shows "Preparing your quote" for both. (affects 7.6)
- A6. New tasks get no supervisor, budget or milestones. Today's task API fills these with made-up values. The PRD assigns a supervisor only after payment. (affects 7.10)
- A7. The form's question names, limits and 8 categories are the reference. Where the form has no limit, this spec sets one: styles and references 1,000, links 2,000, numbers 1,000,000. (affects 5.1 to 5.4)
- A8. The hourly limits are 20 new drafts and 60 uploads per network address. (affects 3.14, 6.13)
- A9. The deadline is counted in the client's time zone, as their browser reports it, and in India time when it reports none. The client's time zone is kept on the task only, not on their account. (affects 7.9, 7.21, 7.22)
- A10. Files are not scanned for viruses in this version, because no scanning service is set up. The PRD requires it. Until then, files are only downloaded, never opened. (affects 6.7, 6.10)
- A11. Submitted draft records are kept for 7 days. (affects 8.4)

## Out of scope

- Any change to the client app. The frontend developer connects it later, including the "You have an unfinished task" banner.
- Sending the code by email. There is no email service yet, so codes are only in the server log.
- Virus scanning of files (see Q2).
- An API that serves the category questions, and an admin screen to edit them.
- Reminders to people who left a draft unfinished.
- Continuing a visitor's draft on another device before they sign in.
- The existing draft and task requests under `/work`. They keep working unchanged and are removed later.
- Quoting, payment and assigning a supervisor or doer.

## Open questions

- Q1. [non-blocking] Will the client app and the backend run under the same main domain in production, such as app.assignx.com and api.assignx.com? If not, Safari and some other browsers will not send the draft cookie, and visitors there will lose their draft. This spec assumes they will.
- Q2. [non-blocking] Which virus scanning service will be used? Decided 2026-12-23: scanning and cloud storage (S3) come later, not in this version. Files stay on the server disk for now.

## Changelog

| Date | What changed | Ticket |
|------|--------------|--------|
| 2026-12-22 | First version | — |
| 2026-12-24 | Deadline counted in the client's time zone as an exact moment, instead of a date in India time; "Within 24 hours" is exactly 24 hours (7.9, 7.12, new 7.21 and 7.22, A9) | AD-9 |
