# Work spec

Status: Approved
Owner (PM): jaspreet
Last updated: 2026-12-25
Requirement source: jaspreet's messages of 2026-12-24 and 2026-12-25, PRD v1.0 sections 8.3, 9.2, 9.3, 9.6, 18.3 and 18.7, and the client app (main at dd52ddf)

## Summary

A signed-in client fills in the 4 steps of the task form, agrees to the Terms of Service and Refund Policy, and submits a task. They can then see all their tasks, search them, filter them by status, open one, edit it until it has a quote, and cancel it until it is paid. Clients see only their own tasks and never see internal costs, margin or staff contact details.

## 1. Users and permissions

1.1 Only a signed-in client can create a task.
1.2 A client can list, open, edit and cancel only their own tasks, and can open only the files on their own tasks.
1.3 A task that belongs to another client gives "task not found", with the same answer as a task that does not exist.
1.4 QQD, support, admin and founder can open the details and files of any task.
1.5 A supervisor can open the details and files only of tasks assigned to them. Any other task gives "task not found".
1.6 Staff cannot list, create, edit or cancel tasks through this feature, and are refused with "access denied". A founder is the exception: a founder passes every role check, as in the rest of the backend, but can list, edit and cancel only tasks they created themselves.
1.7 A doer is refused with "access denied" on every action in this feature. Doers use the doer work spec.

When things go wrong:

1.8 A request without a valid sign-in, or from a suspended or deleted account, is refused with "not signed in" and changes nothing.

## 2. Requests in this feature

2.1 These are the only requests in this feature (all under `/api/v1`):

| Request | What it does | Rules |
|---|---|---|
| `POST /projects/files` | Upload one file for a new or edited task | Section 4 |
| `POST /projects` | Create a task | Section 3 |
| `GET /projects` | List my tasks, with search, status filter and pages | Section 5 |
| `GET /projects/:idOrCode` | Open one task | Section 6 |
| `PATCH /projects/:id` | Edit a task | Section 7 |
| `POST /projects/:id/cancel` | Cancel a task | Section 8 |
| `GET /projects/:id/files` | List a task's files | Section 4 |
| `GET /projects/:id/files/:fileId` | Get a download link for one file | Section 4 |

2.2 Every request under `/work` is removed and answers "not found". `POST /projects` replaces `POST /work/requests`, and `POST /projects/files` replaces `POST /work/attachments/upload`. Drafts belong to the task drafts spec.

When things go wrong:

2.3 A request that sends a field this spec does not name is refused, and the answer names that field.

## 3. Creating a task

3.1 A create request has these fields. Their names, values, required marks and limits are the ones the task drafts requests use (sections 4.1 and 5 of the task drafts spec):

| Field | Name in the request | Required |
|---|---|---|
| Category | `category` | Yes |
| Description | `description` | Yes |
| Category answers | `answers` | As marked for each category |
| Anything else we should know | `extraNotes` | No |
| Files | `fileIds`: the ids from the upload request | No |
| When do you need it | `timing` | No, starts as "No fixed deadline" |
| Custom date | `customDate` | Only for "Custom date" |
| Urgency | `urgency` | No, starts as "Standard" |
| Agreement to the Terms of Service and Refund Policy | `agreement` | Yes |
| Title | `title` | No |
| Client's time zone | `timeZone` | No, India time when missing |

3.2 A task made from a draft and a task made here have the same fields and follow the same rules.
3.3 Each field is saved separately.
3.4 Every upload answers with the file's id, name, type and size, and no address that opens the file.
3.5 The task stores the time of the agreement, the Terms of Service version and the Refund Policy version.
3.6 A request without the agreement, or with it not ticked, is refused with "Please agree to the Terms of Service and Refund Policy", and no task is created.
3.7 A new task has the status "Awaiting quote" and a unique code that starts with "AX-".
3.8 A new task has no budget, price, supervisor, phases or milestones, and its progress is 0.
3.9 The title is the one sent, 4 to 80 characters. If none is sent, it is made from the description as in 7.8 of the task drafts spec.
3.10 The deadline is an exact moment in the client's time zone, worked out as in 7.9, 7.21 and 7.22 of the task drafts spec.
3.11 The client gets the in-app notification "Work request received", and the task's chat opens with "Task submitted".
3.12 The task and its files are saved together: if one part fails, nothing is saved.
3.13 The form can send a request key (`Idempotency-Key`, 1 to 200 characters). If the same client sends the same key again within 24 hours, including twice at the same moment, no second task is created and the answer is the first task.
3.14 The answer to a create request follows the rules for task details in 6.6 and 6.7.

When things go wrong:

3.15 If a field is missing or wrong, no task is created, and the answer names every field to fix and why.
3.16 A description of only spaces, a category not on the list, a date that is not a real date, and a deadline that has already passed everywhere in the world are each refused under 3.15.
3.17 Budget fields and "save as draft" are refused under 2.3, because the form does not have them.
3.18 One client can create at most 20 tasks per hour. Past that, the request is refused with "too many requests".
3.19 If the notification or the chat line fails, the task is still created.

## 4. Files

4.1 Only a signed-in client can upload a file, one file per request.
4.2 The accepted file types, the 25 MB limit per file, the 8 files and 100 MB limits per task, and the 200-character file name limit are those in 6.2, 6.3 and 6.8 of the task drafts spec.
4.3 File names in any language are kept as the client typed them.
4.4 A task accepts only files that the same client uploaded and that are not already on another task.
4.5 Files are private. A file has no public address.
4.6 The file list shows each file's id, name, type, size and the time it was added. It does not include files sent in chat.
4.7 A download link works for 15 minutes, and the file is always downloaded, never opened as a page.
4.8 An uploaded file that is not added to a task within 7 days is deleted.

When things go wrong:

4.9 A file over a limit, of a type not on the list, empty, or a web page or program renamed to an accepted type is refused with the reason, and is not kept.
4.10 A file that the client did not upload, or an outside link given as a file, is refused, and the task is not created or changed.
4.11 If the file cannot be stored, the upload is refused with "could not save the file, please try again".
4.12 An expired or changed download link gives "this link has expired".
4.13 One client can upload at most 60 files per hour. Past that, uploads are refused with "too many requests".

## 5. My tasks

5.1 The list shows the client's own tasks in every status, including cancelled ones.
5.2 Each row shows the task's id, code, title, category, status, status label, quote amount and currency (empty before a quote), deadline, created time, last changed time, whether there are unread chat messages, whether the client has to act, and the quick action.
5.3 Status labels and quick actions are:

| Status | Label | Quick action |
|---|---|---|
| Awaiting quote | Preparing your quote | View |
| Awaiting payment | Quote ready | Pay now |
| In progress | In progress | View |
| In review | Final checks | View |
| Delivered | Ready for your approval | Review |
| Completed | Completed | View |
| Cancelled | Cancelled | View |

5.4 The client has to act on tasks that are "Awaiting payment" with a quote that has not expired, and on "Delivered" tasks.
5.5 Tasks the client has to act on come first. Within each group, the most recently changed task comes first.
5.6 The list has pages of 10 tasks. The app can ask for 1 to 50 per page. The answer includes the page number, the page size and the total number of matching tasks.
5.7 The status filter (`filter`) accepts one value at a time:

| Filter | Shows |
|---|---|
| `all` (when none is sent) | Every task |
| `awaiting_payment` | Awaiting payment |
| `in_progress` | Awaiting quote, In progress, In review |
| `ready_for_approval` | Delivered |
| `completed` | Completed |
| `cancelled` | Cancelled |

5.8 The search (`q`) looks in exactly two fields: the task title and the task code.
5.9 The search matches any part of the title or the code and ignores upper and lower case: "bakery" finds "Landing page for my Bakery", and "4b9f" finds "AX-4B9F21".
5.10 Spaces at the start and end of the search text are ignored, and an empty search shows every task. Characters such as % and _ are searched for as typed.
5.11 The search and the status filter work together: a task must match both.
5.12 The answer also counts the client's quotes awaiting payment and deliveries awaiting approval. These two counts cover all of the client's tasks and ignore the search, the filter and the page.
5.13 A task waiting for changes after a revision request is shown as "In progress".

When things go wrong:

5.14 If nothing matches, or the page is past the last one, the list is empty and the total is still correct.
5.15 An unknown filter, a page below 1, a page size outside 1 to 50, or a search over 100 characters is refused, and the answer names the wrong value.

## 6. Task details

6.1 A task opens by its id or by its code, in upper or lower case.
6.2 The details show the code, title, category, status and label, created time, last changed time, whether there are unread chat messages, and the brief.
6.3 The brief shows the description, the category answers with the question's name, the extra notes, the urgency, the deadline and the files.
6.4 The brief also shows when the client agreed to the terms, and which versions.
6.5 The details list what the client can do now: "edit" only while 7.1 allows it, and "cancel" only while 8.1 allows it. Staff get an empty list.
6.6 Once a quote exists, the details show its amount, currency, note and expiry. Once a task is cancelled, they show when and why. Payment, progress, delivery and completion are empty until those features exist.
6.7 No answer in this feature contains our margin, the expected doer cost, payment provider ids, a supervisor's or doer's name or contact details, internal chat files, or where a file is stored. This holds for clients and staff.
6.8 A task whose deadline is counted in another time zone still shows the same exact moment to everyone.

When things go wrong:

6.9 An id or code that does not exist, or is not in a valid form, gives "task not found".

## 7. Editing a task

7.1 The client can edit a task only while its status is "Awaiting quote".
7.2 The client can change the description, category answers, extra notes, timing, custom date, urgency and files. The title is changed only when a new title is sent.
7.3 The category, code, status and agreement cannot be changed.
7.4 Fields that are not sent stay as they were. An optional field sent as empty is cleared.
7.5 Every changed field follows the same rules as in sections 3 and 4, and required fields cannot be cleared.
7.6 An edit uses the same field names as 3.1.
7.7 Files can be added and removed. The task's limits count the files left after the edit, and a removed file is deleted from storage.
7.8 Changing the timing or the custom date works out the deadline again, counted from the moment of the edit.
7.9 The answer to an edit is the full updated details (section 6).
7.10 Each edit records who made it, when, and the names of the changed fields.

When things go wrong:

7.11 Editing in any other status is refused with "This task can no longer be edited because it already has a quote. Please message your coordinator." For a completed or cancelled task the message is "This task is closed and can no longer be edited."
7.12 If any field is wrong, nothing from that edit is saved, and the answer names every wrong field and why.
7.13 If a quote is set at the same moment as an edit, only one goes first: an edit saved first is part of what is quoted, and an edit that arrives after the quote is refused as in 7.11.
7.14 If the client edits the same task in two tabs, the last change to each field wins.

## 8. Cancelling a task

8.1 The client can cancel a task only while its status is "Awaiting quote" or "Awaiting payment" and nothing has been paid.
8.2 The client can give a reason of up to 500 characters. It is optional.
8.3 Cancelling happens at once and cannot be undone.
8.4 A cancelled task stays in My tasks with the status "Cancelled", the cancel time, and "cancelled by the client". Its brief and files stay.
8.5 The task's chat shows "This task was cancelled" and becomes read-only.
8.6 The client gets an in-app notification that the task was cancelled.
8.7 A client cannot delete a task.

When things go wrong:

8.8 Cancelling a task that is paid, or in any other status, is refused with "This task can no longer be cancelled here. Please contact Support." The task does not change.
8.9 If a payment for the task was started in the last 15 minutes and is not finished, cancelling is refused with "A payment for this task is in progress. Please wait a moment and try again."
8.10 If a payment and a cancel arrive at the same moment, only one succeeds: a paid task is never cancelled this way.
8.11 Cancelling a task that the client already cancelled answers with the cancelled task and does not repeat the chat line or the notification.
8.12 If the chat line or the notification fails, the task is still cancelled.

## 9. Data

9.1 A task stores the fields in 3.1, its code, title, status, deadline and time zone, the agreement with its time and versions, and its created, changed and cancelled times with the cancel reason.
9.2 Tasks, including cancelled ones, are kept with no time limit.
9.3 The record of edits (7.10) and cancellations is kept with no time limit. It holds field names, not the old or new text.
9.4 These are never written to the logs: the description, the answers, the notes, the cancel reason, the search text, file names, file contents and download links.
9.5 The clean-up of unused files (4.8) runs at least once a day.

When things go wrong:

9.6 If the clean-up fails for one file, it continues with the others and tries that one again on the next run.

## Assumptions

- A1. A visitor can still fill in the form before signing up, as the form works today. Their account is created at the last steps, so they are signed in when the task is submitted. (affects 1.1)
- A2. "The 4 forms" are the form's steps Category, Questions, Timing and Review. (affects 3.1)
- A3. Editing stops when the task gets a quote, because the price is based on the brief. The PRD has no editing of a submitted task. (affects 7.1, 7.11)
- A4. The category cannot be edited, because its questions and price depend on it. The client cancels and creates a new task instead. (affects 7.3)
- A5. Files can be changed as part of editing. (affects 7.7)
- A6. Search looks in the title and the code only, as in PRD 9.2 and the search box in the app. (affects 5.8)
- A7. "Awaiting quote" tasks appear under the "In progress" filter, because the PRD and the app have no filter for them. (affects 5.7)
- A8. Staff access is the same as in chat. (affects 1.4, 1.5)
- A9. The file list and download link requests are added because the app already calls them, and private files cannot be opened without them. (affects 2.1, 4.6, 4.7)
- A10. Uploaded files that are never used are deleted after 7 days, as for drafts. (affects 4.8)
- A11. The hourly limits are 20 new tasks and 60 uploads per client. (affects 3.18, 4.13)
- A12. A cancelled task stays in the list, and cancelling cannot be undone. (affects 8.3, 8.4)
- A13. A repeated request key is remembered for 24 hours. (affects 3.13)
- A14. The requests move from `/work` to `/projects`, with the drafts field names, because the PRD and the app's other screens already use `/projects`. (affects 2.1, 2.2, 3.1)
- A15. The database holds no real tasks yet, so old test tasks need no conversion. (affects 3.7)

## Out of scope

- Any change to the client app. The frontend developer changes the form to the new create and upload requests, and until then the form cannot create tasks. It has no edit screen today, so the frontend developer must build one before clients can edit.
- Setting quotes, payment, invoices, refunds, and assigning supervisors or doers.
- Progress, delivery, approval, revisions, flags and ratings.
- Automatic cancelling when a quote expires, and cancelling by support or admin.
- Drafts and submitting a draft. They stay in the task drafts spec.
- A task list or any other task screen for staff.
- Virus scanning, cloud storage and email.

## Open questions

None.

## Changelog

| Date | What changed | Ticket |
|------|--------------|--------|
| 2026-12-25 | First version | — |
