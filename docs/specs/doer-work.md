# Doer work API spec (read side)

Status: Draft
Owner (PM): jaspreet
Last updated: 2026-12-19
Requirement source: `documentation/backend-audit/backend-tickets.md` DO-004, DO-005 (GET only), DO-009 (list and detail only) and DO-013 (list only), checked against what the Dolancer app calls today (`src/features/work/api.ts`, `dashboard/api.ts`, `verification/api.ts`, `training/api.ts`). No Jira tickets.

## Summary

A doer can see their own work: the list of projects they are working on or have finished, one project's task page, their readiness checklist, their verification state and their training list. Everything is read-only and covers only the signed-in doer's own assignments (`project_doers` rows). Nothing in it names the client or repeats anything the client wrote (BR-001).

These five endpoints are what the Dolancer My work list, task page, home readiness strip, verification page and training page load. Before this, all five returned 404.

## 1. Users and permissions

1.1 Every endpoint requires a signed-in user with the DOER role. Any other role, founders included, gets 403 "access denied". A request without a valid sign-in gets 401.
1.2 A doer sees only assignments where they are the doer. Naming someone else's assignment, an assignment id that does not exist, or one that is not a valid id gives 404 "work not found". The response never says whether the id exists.
1.3 Offers (`OFFERED`, `DECLINED`, `EXPIRED` assignments) are not work. They never appear here; they belong to the offers API (DO-007).

## 2. My work list: `GET /api/v1/doer/projects`

Query: `bucket` = `active` (default) or `closed`; `limit` 1 to 100 (default 50); `cursor` = the `nextCursor` of the previous page.

2.1 `active` lists assignments in `ACCEPTED` whose project is `IN_PROGRESS`, `REVISION_REQUESTED`, `IN_REVIEW` or `DELIVERED`.
2.2 `closed` lists assignments in `COMPLETED` or `REMOVED`, and `ACCEPTED` assignments whose project is `COMPLETED` or `CANCELLED`.
2.3 An `ACCEPTED` assignment on a project that is not yet paid for (`DRAFT`, `UNDER_REVIEW`, `AWAITING_QUOTE`, `AWAITING_PAYMENT`) is in neither list.
2.4 Newest first (assignment created time, then id). The response is `{ items: WorkItem[], nextCursor: string | null }`. `nextCursor` is null on the last page. An unknown or foreign cursor gives 400.
2.5 Any other `bucket` value, or a `limit` outside 1 to 100, gives 400.

## 3. Task page: `GET /api/v1/doer/projects/:id`

3.1 `:id` is the assignment (`project_doers`) id, the same `workId` that doer chat inbox rows carry.
3.2 Returns one `WorkItem` if the assignment is in the active or closed list for this doer (rules 2.1 and 2.2), else 404.

## 4. The work item

| Field                               | Value                                                                                                              |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `id`                                | assignment id                                                                                                      |
| `projectId`                         | project id (opaque)                                                                                                |
| `projectCode`                       | the project's reference code, e.g. `AX-000123`                                                                     |
| `category`                          | project category enum, e.g. `GRAPHIC_DESIGN`                                                                       |
| `discipline`                        | the doer's discipline on this project, e.g. `Design`                                                               |
| `doerStatus`                        | see 4.1                                                                                                            |
| `projectStatus`                     | see 4.2                                                                                                            |
| `started`, `startedAt`              | `false`, `null`: nothing records a start yet (DO-009 lifecycle)                                                    |
| `workingLink`, `workingLinkReady`   | the working link the supervisor set for this doer, and whether it is set. Only ever returned to the assigned doer. |
| `stageNote`, `progressPercent`      | `null`: the doer's stage note is not stored yet                                                                    |
| `qcBounceCount`, `lastBounceReason` | `0`, `null`: QC bounces are not stored yet                                                                         |
| `revisionCount`, `revisionReason`   | `0`, `null`. A client's revision reason is client-written and is never returned.                                   |
| `payoutInrMinor`                    | the doer's gross payout for this part, in paise                                                                    |
| `payoutStatus`                      | `pending`, `queued`, `paid`, `withheld` or `failed`                                                                |
| `brief`                             | the supervisor's scope note for this part, or `null`. Never the client's description.                              |
| `deadlineUtc`                       | the project deadline date as an ISO time, or `null`                                                                |
| `supervisor`                        | `{ firstName }` of the project supervisor, or `null`                                                               |
| `client`                            | always `{ label: "Client" }`                                                                                       |
| `requiredTraining`                  | `[]` (training modules are not stored yet)                                                                         |
| `createdAt`, `updatedAt`            | assignment created time; the later of the assignment's and the project's update time                               |

4.1 `doerStatus`, first match wins: assignment `REMOVED` gives `removed`; project `CANCELLED` gives `cancelled`; assignment `COMPLETED` or project `COMPLETED` gives `approved`; project `DELIVERED` gives `awaiting_client`; `IN_REVIEW` gives `submitted`; `REVISION_REQUESTED` gives `changes_requested`; otherwise (`IN_PROGRESS`) `not_started`.
4.2 `projectStatus` is the doer-facing project state: `in_progress` (`IN_PROGRESS` and `REVISION_REQUESTED`), `in_review`, `delivered`, `completed` or `cancelled`. A removed doer's item shows `cancelled`.
4.3 Never in any response: the project title, outcome or detailed description, notes, features, reference links, attachments, budget, quote, price, margin, client id, name or contact details, other doers, or the doer's tax amounts.

## 5. Readiness: `GET /api/v1/doer/readiness`

5.1 Returns `{ prompt, eligibleForOffers, items, done, total, training }` with four items, in order:

- `profile` "Complete your profile": done when the doer has at least one field (skill area) on their profile.
- `portfolio` "Add a portfolio item": done when the profile has at least one portfolio item.
- `verification` "Verify your identity": done when verification is `VERIFIED`; also carries `state` (`UNVERIFIED`, `SUBMITTED`, `VERIFIED`, `REJECTED`).
- `payout` "Add payout details": done when a payout account is on file (a payout account row that is not `DISABLED` or `VALIDATION_FAILED`, or a payout method on the profile).
  5.2 `done` counts done items; `total` is 4.
  5.3 `eligibleForOffers` is true only when verification is `VERIFIED` and the account is `ACTIVE`. Training never counts (FR-DO-007).
  5.4 `training` is `{ recommendedModules: 0, completed: 0, gating: false }` until training modules exist.
  5.5 `prompt` is "Want to start earning? Get verified." while unverified or rejected, "We're checking your details." while submitted, and "You're ready for offers." when eligible.
  5.6 A doer with no doer profile row still gets 200: every item not done, state `UNVERIFIED`.

## 6. Verification state: `GET /api/v1/doer/verification`

6.1 Returns `{ status, rejectedReason: null, submittedAt: null, verifiedAt, documents: [], panLast4: null, payoutMethodOnFile }`.
6.2 `status` is the profile's verification status (`UNVERIFIED` when there is no profile). `verifiedAt` is set only when verified. `payoutMethodOnFile` follows rule 5.1 `payout`.
6.3 Document storage, the rejection reason, the submission time and the PAN last four are not stored yet, so those fields are empty. Document URLs are never returned.

## 7. Training list: `GET /api/v1/doer/training`

7.1 Returns `{ items: [] }`: there are no training modules in the database yet. (DO-013 names the list `modules`; Dolancer reads `items`, so `items` is used.)

## 8. Not in this spec (Dolancer calls them; they still 404)

- Work lifecycle: `POST /doer/projects/:id/start`, `POST /doer/projects/:id/submit`, `PUT /doer/projects/:id/stage-note` (DO-009 points 3 to 5; needs `started_at`, `submitted_at` and stage-note columns).
- Training detail and completion: `GET /doer/training/:id`, `POST /doer/training/:id/grade`, `POST /doer/training/:id/complete` (DO-013; needs training tables).
- Verification submission: `POST /doer/verification`, `POST /doer/verification/documents` (DO-005).
- Profile, availability, portfolio, terms, payout methods, offers, pool, earnings, level and referrals (DO-001 to DO-003, DO-006 to DO-008, DO-010 to DO-012).

## 9. Open questions

Q1. The task page shows the project deadline. Should doers get an earlier internal deadline instead? There is no field for one yet.
Q2. Until a start is recorded, every active part on an in-progress project shows "Ready to start" (or "Link needed"), and the Start button returns 404. Acceptable until the DO-009 lifecycle lands?
Q3. Payments spec rule M11 lists `workingLink` among fields doer-facing responses never contain, while DO-009 and FR-DO-012 return it to the assigned doer (Start needs it). This spec follows DO-009: a doer sees only their own part's link, never another doer's. Confirm.
