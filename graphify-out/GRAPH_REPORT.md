# Graph Report - LuebbertAPP  (2026-12-03)

## Corpus Check
- 166 files · ~250,753 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 2 file(s) not represented in the graph (top: (none) 2)

## Summary
- 2167 nodes · 4835 edges · 119 communities (90 shown, 29 thin omitted)
- Extraction: 92% EXTRACTED · 8% INFERRED · 0% AMBIGUOUS · INFERRED: 378 edges (avg confidence: 0.88)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `0756c5c9`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- plEditRow
- wochenplan.js
- Timesheet Shifts
- Project Folders
- Employee Management
- Plan Parsing Helpers
- PIN Authentication
- Material Checklist
- Product Catalog Media
- Job Orders Board
- Shared Utilities
- public.protocols
- App Shell Settings
- plRender
- Reminder Edge Function
- Protocol Form Helpers
- public
- Department Mail Routing
- PIN Login Functions
- Admin KPI Dashboard
- Monthly Billing Summary
- Error Logging Client
- saveProtDraft
- nav.js
- Push Reminder Setup
- saveDashProtEdit
- Settings Tab
- renderProtSectionNav
- 20261211_protokoll_verlauf.sql
- Order Staffing Schema
- Today Overview
- Error Inbox Tab
- UI Menus Combobox
- Dashboard Worker Admin
- My Shifts View
- buildProtPdfDoc
- Cost Formulas
- exportDashMonthClose
- Order Slot Matching
- Error Reports Schema
- Worker List Management
- Plan Inbox Polling
- Shift Interest Cancellations
- public.shifts_overlap_guard
- ask-shift/index.ts
- saveProtokoll
- planen.js
- On-Site Plans
- AppDev protocol (short design)
- Order Text Parser
- PWA Manifest
- Plan Shifts Checks Schema
- renderProtPersonnel
- Auth Display Names
- plan-ics.mjs
- fahrertag.js
- View-As Role Switch
- Plan PDF Reader
- saveProtDraft
- Problem Report Form
- Draft Plan Schema
- Service Worker Cache
- Changelog Popup
- loadProtFromHistory
- plPlace
- was drin ist
- Plan Inbox Schema
- planer.js
- plSaveSheet
- renderRoleRatesList
- Supabase Client Config
- Shift Role Backup
- loadDashInsights
- renderDashMissing
- pad
- Lübbert App
- public.department_mail_log
- openDashProtEdit
- notify-attendance/index.ts
- Lübbert App
- public.ask_log
- frage.js
- public.set_staff_ratings
- dashStartProtokollFromPlan
- notify-folder/index.ts
- renderDashboardTable
- public.material_pictures
- plSave
- public.push_queue
- pushTo
- protSaveArchive
- public.app_users
- escapeHtml

## God Nodes (most connected - your core abstractions)
1. `runDaily()` - 27 edges
2. `saveProtDraft()` - 26 edges
3. `wpMe()` - 25 edges
4. `_mcRender()` - 23 edges
5. `fetchShiftsNow()` - 21 edges
6. `calcProtCosts()` - 21 edges
7. `saveProtokoll()` - 21 edges
8. `renderProtPersonnel()` - 21 edges
9. `openMaterialCheck()` - 20 edges
10. `renderProtSectionNav()` - 19 edges

## Surprising Connections (you probably didn't know these)
- `3. Quick Einsatz without Bestätigung` --references--> `plEditRow()`  [INFERRED]
  docs/superpowers/specs/2026-11-25-planen-flow-design.md → js/planer.js
- `Task 4: AppDev mail wording` --references--> `sections()`  [INFERRED]
  docs/superpowers/plans/2026-11-28-appdev-protokoll.md → supabase/functions/send-protocol-mail/mail.mjs
- `E. Betrieb, IT, Datenschutz (Briefing Abschnitt 8, Jennis Mail)` --references--> `gmailConfigured()`  [INFERRED]
  docs/TODO-jenni-briefing-2026-11-30.md → supabase/functions/_shared/gmail.ts
- `Global Constraints` --references--> `produktSafeUrl()`  [INFERRED]
  docs/superpowers/plans/2026-11-28-material-bilder.md → js/produkte.js
- `Task 6: Publish inside PLANEN` --references--> `planDiff()`  [INFERRED]
  docs/superpowers/plans/2026-11-25-planen-flow.md → js/plan-parser.js

## Import Cycles
- None detected.

## Communities (119 total, 29 thin omitted)

### Community 0 - "plEditRow"
Cohesion: 0.23
Nodes (13): plAddDays(), plBounds(), plDayShort(), plE(), plEditRow(), plIso(), plJobPickHtml(), plMonday() (+5 more)

### Community 1 - "wochenplan.js"
Cohesion: 0.05
Nodes (102): PLANEN flow Implementation Plan, 6. Publish inside PLANEN, planShiftFromDb(), initWochenplan(), wpAddDays(), wpAskVorbehalt(), wpAvailCalendarHtml(), wpAvailDayHtml() (+94 more)

### Community 2 - "Timesheet Shifts"
Cohesion: 0.06
Nodes (89): addShift(), buildDays(), buildWeekEntries(), calcDay(), calcTotal(), canEditSignedShifts(), clearShiftSig(), clearUnsyncedFlag() (+81 more)

### Community 3 - "Project Folders"
Cohesion: 0.06
Nodes (77): addEinsatzRow(), closeOrdnerDetail(), closeOrdnerForm(), collectOrdnerTreeIds(), createSubfolder(), deleteCurrentOrdner(), deleteOrdner(), deleteOrdnerFile() (+69 more)

### Community 4 - "Employee Management"
Cohesion: 0.05
Nodes (71): C. Priorität 2 (Stichtag 01.01.2027, alles nicht gebaut), minorShiftIssues(), mitAddMonths(), mitAddPayLevel(), mitAdminDeletePhoto(), mitAfterLogin(), mitAfterUserCreated(), mitAssign() (+63 more)

### Community 5 - "Plan Parsing Helpers"
Cohesion: 0.07
Nodes (51): A. Schnelle Fixes (Jennis Mail 29.11.), RFC-5545, nextOwnShift(), planAliasKey(), planBandColor(), planBands(), planCellLines(), planChangedFields() (+43 more)

### Community 6 - "PIN Authentication"
Cohesion: 0.09
Nodes (48): allUsers, authPinMode(), authSessionChanged(), authStartState(), cachedOwnProfile(), closePinSheet(), confirmPinReset(), enforceUI() (+40 more)

### Community 7 - "Material Checklist"
Cohesion: 0.07
Nodes (70): Global Constraints, Material Pictures Implementation Plan, Review Focus, Task 1: Table, rollback, check, Task 2: Pure helpers, Task 3: List, thumbnail and picking sheet, Task 4: Release, closeMaterialCheck() (+62 more)

### Community 8 - "Product Catalog Media"
Cohesion: 0.07
Nodes (56): Anti-goals, Approaches considered, Constraints, Design, Goals, Intent and why, Left to the builder, My calls (change if wrong) (+48 more)

### Community 9 - "Job Orders Board"
Cohesion: 0.08
Nodes (56): Anti-goals (would make this a failure even if it works), Approaches, Calls made while writing (check these), Constraints, Goals, Left to the builder, Non-goals, PLANEN: smooth flow from Auftrag to published week (+48 more)

### Community 10 - "Shared Utilities"
Cohesion: 0.09
Nodes (6): canSeeCosts(), pdfPatch(), pdfText(), shiftNetHours(), timeToMins(), userHasRole()

### Community 11 - "public.protocols"
Cohesion: 0.08
Nodes (21): public.apply_app_settings(), public.apply_app_settings(), public.folder_deletion_log, public.apply_app_settings(), public.app_user_private, public._rls_policy_backup, shifts_booking_guard, public.apply_app_settings() (+13 more)

### Community 12 - "App Shell Settings"
Cohesion: 0.09
Nodes (33): addDepartment(), applyTheme(), closeSettingsModal(), closeSigModal(), deleteDepartment(), deptLabel(), exitToMenu(), formatEarnings() (+25 more)

### Community 13 - "plRender"
Cohesion: 0.15
Nodes (22): Review Focus, Task 1: Migration `20261205_planen_flow`, Task 2: Every Auftrag phase reaches PLANEN ("MA?"), Task 3: Auftrag sync with hand-edit protection, Task 5: Draft on open, Planung sets MA numbers, 1. Every Auftrag phase reaches PLANEN, 2. Auftrag sync with hand-edit protection, 3. Quick Einsatz without Bestätigung (+14 more)

### Community 14 - "Reminder Edge Function"
Cohesion: 0.11
Nodes (40): CORS, Db, Input, json(), runDaily(), runEvening(), runHoursCheck(), runTest() (+32 more)

### Community 15 - "Protocol Form Helpers"
Cohesion: 0.10
Nodes (28): loadProtDraft(), protAddPhotos(), protDraftBelongsTo(), protDriverBusyCount(), protDriverSame(), protFilterScope(), protGuessVehicleType(), protIsMine() (+20 more)

### Community 16 - "public"
Cohesion: 0.11
Nodes (22): public.auth_user_set_display_name(), public.app_users_pl_guard(), public.app_users_pl_guard(), public.register_push_subscription(), public.renew_calendar_token(), public.shifts_booking_guard(), protocol_shift_replaces_own, public.protocol_shift_replaces_own() (+14 more)

### Community 17 - "Department Mail Routing"
Cohesion: 0.11
Nodes (33): AREA_LABELS, AREA_ORDER, buildDepartmentBody(), buildDepartmentSubject(), DEFAULT_ROUTES, DEPARTMENT_EMAIL_RE, departmentFeedback(), departmentRecipient() (+25 more)

### Community 18 - "PIN Login Functions"
Cohesion: 0.14
Nodes (24): CORS, json(), serverError(), CORS, json(), serverError(), CORS, json() (+16 more)

### Community 19 - "Admin KPI Dashboard"
Cohesion: 0.16
Nodes (26): adminBindChart(), adminDelta(), _adminDeltaHtml(), adminFmtNum(), adminFourthKpiHtml(), adminHashFor(), _adminIsAdmin(), adminIsPatryk() (+18 more)

### Community 20 - "Monthly Billing Summary"
Cohesion: 0.14
Nodes (29): dashBillingCutoff(), dashBillingRange(), dashBookMonth(), dashBuildMonthWeeks(), dashCloseKeys(), dashDayOpts(), dashDayPaid(), dashLoadMonthSummary() (+21 more)

### Community 21 - "Error Logging Client"
Cohesion: 0.17
Nodes (23): breadcrumb(), deviceString(), _errEnqueue(), _errInit(), errorContextSnapshot(), errorFingerprint(), errQueuePut(), _errQueueRead() (+15 more)

### Community 22 - "saveProtDraft"
Cohesion: 0.18
Nodes (16): calcProtCosts(), onProtDriverName(), openProtCostSheet(), protApplyPlanPersonnel(), protApplyPlanTransports(), protAutoNight(), protDriverHint(), protRefreshDriverHints() (+8 more)

### Community 23 - "nav.js"
Cohesion: 0.33
Nodes (11): navActiveSection(), navActiveTab(), navCurrentView(), navGo(), navHubPaint(), navHubSections(), navIcon(), navOpen() (+3 more)

### Community 24 - "Push Reminder Setup"
Cohesion: 0.21
Nodes (22): enablePushReminders(), erFolderProjectNo(), erJobForShift(), erPickFolder(), erPickJob(), erPickShift(), erPlanLocation(), erPlanShifts() (+14 more)

### Community 25 - "saveDashProtEdit"
Cohesion: 0.09
Nodes (40): calcDashProtTotal(), closeDashProtEdit(), dashAbsentRows(), dashAttendanceOf(), dashAttKey(), dashboardCurrentShifts, dashboardProtocols, dashboardWorkers (+32 more)

### Community 26 - "Settings Tab"
Cohesion: 0.18
Nodes (25): addVehicleRateRow(), appSetting(), appSettingsFromCache(), changedSettings(), loadAppSettings(), _readSettingsForm(), readVehicleRates(), renderSettingsTab() (+17 more)

### Community 27 - "renderProtSectionNav"
Cohesion: 0.14
Nodes (25): Task 1: Gate and Aktion option, Task 2: Reduced form, protAppDevAllowed(), protApplyAppDevLabels(), protApplyAppDevUi(), protApplySide(), protApplyStep(), protBasisValues() (+17 more)

### Community 28 - "20261211_protokoll_verlauf.sql"
Cohesion: 0.23
Nodes (8): log_protocol_change, protocol_changes_protocol, protocols_drop_changes, protocols_first_mail, public.log_protocol_change(), public.protocol_changes, public.protocols_drop_changes(), public.protocols_first_mail()

### Community 29 - "Order Staffing Schema"
Cohesion: 0.17
Nodes (12): public.order_parsed, public.order_staffing, order_applications_decided, public.order_applications, public.order_applications_decided(), public.order_plan_links, public.order_slots(), einsaetze_job_no_idx (+4 more)

### Community 30 - "Today Overview"
Cohesion: 0.22
Nodes (20): heuteAddDays(), heuteAusfallHtml(), heuteCount(), heuteDm(), heuteEuro(), heuteMissingHourDays(), heuteMonday(), heuteMonthModel() (+12 more)

### Community 31 - "Error Inbox Tab"
Cohesion: 0.22
Nodes (18): autoResolveCandidates(), drawErrorsTab(), errorsBadgeCount(), fehlerAutoResolve(), _fehlerButtons(), _fehlerDate(), _fehlerErrorHtml(), fehlerJump() (+10 more)

### Community 32 - "UI Menus Combobox"
Cohesion: 0.18
Nodes (12): closeUiMenu(), openTopbarMenu(), openUiMenu(), topbarMenuItems(), uiArg(), uiComboHtml(), uiComboMatches(), uiComboRender() (+4 more)

### Community 33 - "Dashboard Worker Admin"
Cohesion: 0.12
Nodes (22): addDashboardUser(), approveShifts(), closeDashWorker(), closeEditWorker(), closeShiftEditModal(), dashEditPause(), dashRefreshRateUsers(), dashShiftSaveRole() (+14 more)

### Community 34 - "My Shifts View"
Cohesion: 0.27
Nodes (15): meineAddMonths(), meineCutoff(), meineDayLabel(), meineEsc(), meineHours(), meineLinkRows(), meineNetMins(), meinePdf() (+7 more)

### Community 35 - "buildProtPdfDoc"
Cohesion: 0.20
Nodes (15): AppDev Protocol Implementation Plan, Global Constraints, Review Focus, Task 3: AppDev PDF, Task 4: AppDev mail wording, Task 5: Release prep, buildProtPdfDoc(), getEffectivePersonnelRate() (+7 more)

### Community 36 - "Cost Formulas"
Cohesion: 0.09
Nodes (34): Abgleich 30.11. abends, Annahmen und Grenzen dieser Liste, B. Priorität 1 bis zur Freigabe (07.–11.12.), D. Priorität 3 (Januar bis Frühjahr), E. Betrieb, IT, Datenschutz (Briefing Abschnitt 8, Jennis Mail), F. Nicht-Code, Lübbert App: Aufgabenliste (Stand 30.11.2026), Regeln für den Bearbeiter (aus CLAUDE.md) (+26 more)

### Community 37 - "exportDashMonthClose"
Cohesion: 0.32
Nodes (8): dashCompressSigs(), dashDe(), dashDownload(), dashDrawMonth(), dashMonthCsv(), exportDashboardMonthlyPDF(), exportDashboardMonthlyPDFRun(), exportDashMonthClose()

### Community 38 - "Order Slot Matching"
Cohesion: 0.25
Nodes (12): ordAssignedIds(), ordAttachSlots(), ordCanApply(), ordMatchSlot(), ordPhaseFits(), ordShiftRange(), ordSlotDate(), ordSlotVenue() (+4 more)

### Community 39 - "Error Reports Schema"
Cohesion: 0.23
Nodes (9): app_errors_last_seen_idx, bug_reports_created_idx, public.app_error_rate, public.app_error_rate_ok(), public.app_error_users, public.app_errors, public.bug_reports, public.log_error() (+1 more)

### Community 40 - "Worker List Management"
Cohesion: 0.18
Nodes (15): dashCanSprinter(), dashGroupLabel(), dashInactiveHtml(), dashIsFest(), dashMayManageStaff(), dashMayResetPin(), dashResetWorkerPin(), dashSelectedWorker() (+7 more)

### Community 41 - "Plan Inbox Polling"
Cohesion: 0.15
Nodes (13): authPassed(), MAX_PDF_BYTES, parseAllowed(), PLAN_FILE_RE, planParts(), senderAllowed(), storagePath(), CORS (+5 more)

### Community 42 - "Shift Interest Cancellations"
Cohesion: 0.22
Nodes (10): plan_shift_interest_user_id_idx, public.plan_shift_interest, plan_shift_interest_decided, public.order_applications_decided(), plan_cancellations_decided, plan_cancellations_decided_by_idx, plan_cancellations_replacement_user_id_idx, plan_cancellations_user_id_idx (+2 more)

### Community 43 - "public.shifts_overlap_guard"
Cohesion: 0.22
Nodes (8): public.shifts_overlap_guard(), shifts_overlap_guard, _att, protocol_attendance_person, protocol_attendance_user, public.attendance_alerts(), public.protocol_attendance, public.set_protocol_attendance()

### Community 44 - "ask-shift/index.ts"
Cohesion: 0.33
Nodes (7): askLabel(), askPush(), askRef(), MAX_ASKS_PER_HOUR, mayAsk(), mayBeAsked(), CORS

### Community 45 - "saveProtokoll"
Cohesion: 0.14
Nodes (18): protAttendanceRows(), protCanRateStaff(), protFindDuplicate(), protIncompleteNames(), protJobNo(), protJobNoValid(), protLongerThanAl(), protMinorWarnings() (+10 more)

### Community 46 - "planen.js"
Cohesion: 0.08
Nodes (53): Task 4: Quick Einsatz, duplicate, Woche vorbereiten, Task 7: Table view on wide screens, initPlanen(), pnAlertsHtml(), pnAsked(), pnAskRef(), pnAskTarget(), pnAvatar() (+45 more)

### Community 47 - "On-Site Plans"
Cohesion: 0.33
Nodes (10): voBlockHtml(), voEsc(), voFill(), voFind(), voFolderTree(), voOpenPlan(), voOpenPlans(), voPickFolder() (+2 more)

### Community 48 - "AppDev protocol (short design)"
Cohesion: 0.18
Nodes (10): Anti-goals (failure even if it "works"), AppDev protocol (short design), Approaches considered, Constraints, Decisions made together, Goals, Intent and why, Left to the builder (+2 more)

### Community 49 - "Order Text Parser"
Cohesion: 0.31
Nodes (6): orderDays(), orderIsBillingJob(), orderParse(), orderParseLieferschein(), orderRange(), orderStripPhones()

### Community 50 - "PWA Manifest"
Cohesion: 0.20
Nodes (9): background_color, description, display, icons, name, orientation, short_name, start_url (+1 more)

### Community 51 - "Plan Shifts Checks Schema"
Cohesion: 0.24
Nodes (7): public.fits_plan_slot(), order_checks_plan_date_idx, order_checks_stamp, order_checks_updated_by_idx, public.order_check_mine(), public.order_checks, public.fits_plan_slot()

### Community 52 - "renderProtPersonnel"
Cohesion: 0.21
Nodes (17): onProtPersonnelName(), protAttLabel(), protClampPause(), protDefaultFunction(), protExtendedPause(), protMinor(), protPauseHint(), protPauseHintText() (+9 more)

### Community 53 - "Auth Display Names"
Cohesion: 0.27
Nodes (7): app_users_sync_display_name, auth_user_set_display_name, public.app_users_sync_display_name(), public.login_names(), public.pin_lockouts, public.pin_register_failure(), public.pin_reset_log

### Community 54 - "plan-ics.mjs"
Cohesion: 0.17
Nodes (16): dedupeShifts(), parseToken(), windowStart(), CORS, RFC-5545, PLAN_WHEN_LABELS, planEventName(), planIcs() (+8 more)

### Community 55 - "fahrertag.js"
Cohesion: 0.15
Nodes (29): fahrAddStop(), fahrApprove(), fahrCleanStops(), fahrDm(), fahrGuessVehicle(), fahrHours(), fahrInitAccess(), fahrIsDriver() (+21 more)

### Community 56 - "View-As Role Switch"
Cohesion: 0.44
Nodes (8): openViewAsMenu(), setViewAs(), viewAsApply(), viewAsChip(), viewAsEffective(), viewAsIsAdmin(), viewAsReal(), viewAsStored()

### Community 57 - "Plan PDF Reader"
Cohesion: 0.43
Nodes (6): _planApply(), _planHex(), _planMul(), _planReadPages(), _planShapes(), readPlanPdf()

### Community 58 - "saveProtDraft"
Cohesion: 0.13
Nodes (24): addProtPersonnel(), addProtTransport(), clearProtForm(), clearProtSig(), growProtText(), initProtokoll(), initProtSig(), protDraftOwner() (+16 more)

### Community 59 - "Problem Report Form"
Cohesion: 0.52
Nodes (6): buildProblemPayload(), closeProblemForm(), openProblemForm(), _problemSnapshot(), sendProblemForm(), toggleProblemTech()

### Community 60 - "Draft Plan Schema"
Cohesion: 0.33
Nodes (5): app_users_plans_week_guard, plan_draft_shifts_touch, public.plan_draft_shifts, public.plan_draft_weeks, public.plans_week()

### Community 61 - "Service Worker Cache"
Cohesion: 0.50
Nodes (3): assetUrlsOf(), LAZY_ASSETS, precache()

### Community 62 - "Changelog Popup"
Cohesion: 0.67
Nodes (3): CHANGELOG, showChangelogIfNew(), unseenChangelog()

### Community 63 - "loadProtFromHistory"
Cohesion: 0.29
Nodes (7): fetchAppUsers(), loadProtFromHistory(), populateAlPlSelects(), protPdfFileName(), protPersonOptionsHtml(), protServerSignature(), reExportProtPDF()

### Community 64 - "plPlace"
Cohesion: 0.16
Nodes (21): plAddPerson(), plCancelDone(), plCancelDrop(), plMeldungSet(), plMeldungTargets(), plMinorAtNight(), plPickedRole(), plPlace() (+13 more)

### Community 65 - "was drin ist"
Cohesion: 0.17
Nodes (12): 🛡️ Admin-Seite (nur Admin), 🧩 Besetzungsplaner (testversion), 📊 Dashboard (AL, PL, Buchhaltung, Admin), 🔔 Erinnerungen, ⚙️ Optionen, 📦 Produktdatenbank, 📁 Projektordner, 📋 Protokoll (+4 more)

### Community 66 - "Plan Inbox Schema"
Cohesion: 0.83
Nodes (3): plan_inbox_handled_by_idx, plan_inbox_status_idx, public.plan_inbox

### Community 67 - "planer.js"
Cohesion: 0.11
Nodes (24): Global Constraints, plApplied(), plAppliedFor(), plAttachJob(), plAttachPlan(), plFilled(), plForInsert(), plIsDriver() (+16 more)

### Community 68 - "plSaveSheet"
Cohesion: 0.14
Nodes (18): plCandidates(), plCloseSheet(), plDraftSync(), plExportPdf(), plKind(), plKindTag(), plLines(), plManualAfter() (+10 more)

### Community 69 - "renderRoleRatesList"
Cohesion: 0.32
Nodes (8): addRoleRateRow(), dashRoleOptions(), dashRoleRowAuto(), dashSyncInternal(), openEditWorker(), removeRoleRateRow(), renderRoleRatesList(), updateRoleRateRow()

### Community 74 - "loadDashInsights"
Cohesion: 0.29
Nodes (10): dashBees(), dashEligible(), dashInactive(), dashIsNightShift(), dashNightRanking(), dashNoNight(), dashPersonBtn(), dashShiftNightMins() (+2 more)

### Community 76 - "renderDashMissing"
Cohesion: 0.25
Nodes (9): dashMayWaive(), dashUnwaiveMissing(), dashUserName(), dashWaiveMissing(), loadDashMissing(), refreshDashboardOnce(), renderDashMissing(), toggleDashMissing() (+1 more)

### Community 88 - "pad"
Cohesion: 0.22
Nodes (10): currentWeekVal(), fmtDate(), fmtDateFull(), getBillingKeyForDate(), getBillingPeriodLabel(), getMondayFromWeekVal(), getMonthKeyFromWeek(), localDateStr() (+2 more)

### Community 90 - "Lübbert App"
Cohesion: 0.22
Nodes (9): loadLib(), needLib(), showToast(), easter egg, für entwickler, login, Lübbert App, sicherheit (+1 more)

### Community 91 - "public.department_mail_log"
Cohesion: 0.83
Nodes (3): department_mail_log_protocol_idx, department_mail_log_sent_at_idx, public.department_mail_log

### Community 92 - "openDashProtEdit"
Cohesion: 0.18
Nodes (11): addDashPeShift(), addDashProtTransport(), dashShiftToRow(), openDashProtEdit(), removeDashPeShift(), renderDashPeActionSeg(), renderDashPeShifts(), renderDashPeSide() (+3 more)

### Community 93 - "notify-attendance/index.ts"
Cohesion: 0.36
Nodes (5): CORS, ALERT_STATUSES, ATTENDANCE_LABELS, buildAttendancePushes(), ddmm()

### Community 94 - "Lübbert App"
Cohesion: 0.33
Nodes (5): Branches, builds, databases, Checking the UI (keep image tokens low), Database queries (keep answers small), graphify, Lübbert App

### Community 97 - "public.ask_log"
Cohesion: 0.33
Nodes (7): ask_log_asked_by_idx, protocols_mark_edited, public.ask_log, public.protocols_mark_edited(), public.answer_ask(), public.ask_answers(), public.my_open_asks()

### Community 98 - "frage.js"
Cohesion: 0.70
Nodes (4): frageAnswer(), frageCheck(), frageMeldung(), frageShow()

### Community 101 - "public.set_staff_ratings"
Cohesion: 0.83
Nodes (3): public.set_staff_ratings(), public.staff_ratings, staff_ratings_user

### Community 104 - "dashStartProtokollFromPlan"
Cohesion: 0.67
Nodes (3): dashMergePlanPeople(), dashStartProtokollFromPlan(), planAlUserId()

### Community 105 - "notify-folder/index.ts"
Cohesion: 0.11
Nodes (19): chunk(), dueFolderTrees(), hasUpcomingJob(), pathsNotIn(), storagePaths(), CORS, CORS, buildFolderPushes() (+11 more)

### Community 106 - "renderDashboardTable"
Cohesion: 0.16
Nodes (15): dashMonthStats(), dashNkEuro(), dashNkHours(), dashNkJobHtml(), dashNkRowHtml(), dashNkTransportCost(), dashProtMatches(), dashProtToEntry() (+7 more)

### Community 107 - "public.material_pictures"
Cohesion: 0.60
Nodes (3): material_pictures_linked_by_idx, material_pictures_product_idx, public.material_pictures

### Community 108 - "plSave"
Cohesion: 0.19
Nodes (17): Task 6: Publish inside PLANEN, plAfterPublish(), plCanEdit(), plCanOpen(), plCanPublish(), plDeleteRow(), plDeleteWeek(), plIsAppWeek() (+9 more)

### Community 113 - "pushTo"
Cohesion: 0.22
Nodes (9): CORS, Db, inactivityPlan(), flushPushQueue(), pushTo(), berlinHourOf(), isQuietHour(), QUIET_FROM (+1 more)

### Community 116 - "protSaveArchive"
Cohesion: 0.22
Nodes (14): deleteProtHistory(), mailProtokoll(), markProtMailed(), mergeProtHistory(), protAlreadyMailed(), protArchiveShrink(), protRowToEntry(), protSaveArchive() (+6 more)

### Community 117 - "public.app_users"
Cohesion: 0.06
Nodes (29): app_users_pl_guard, app_users_pl_guard, public.sees_plan_interest(), public.sees_plan_interest(), public.app_role(), public.user_directory(), public.availability, public.availability_people() (+21 more)

### Community 120 - "escapeHtml"
Cohesion: 0.67
Nodes (3): escapeHtml(), jsAttrArg(), safeNote()

## Knowledge Gaps
- **2 isolated node(s):** `RFC-5545`, `RFC-5545`
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 306 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **29 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `Lübbert App: Aufgabenliste (Stand 30.11.2026)` connect `Cost Formulas` to `Employee Management`, `Plan Parsing Helpers`?**
  _High betweenness centrality (0.074) - this node is a cross-community bridge._
- **What connects `RFC-5545`, `RFC-5545` to the rest of the system?**
  _2 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `wochenplan.js` be split into smaller, more focused modules?**
  _Cohesion score 0.050628610261637785 - nodes in this community are weakly interconnected._
- **Why does `A. Schnelle Fixes (Jennis Mail 29.11.)` connect `Plan Parsing Helpers` to `Job Orders Board`, `plSaveSheet`, `ask-shift/index.ts`, `Cost Formulas`?**
  _High betweenness centrality (0.068) - this node is a cross-community bridge._
- **Should `Timesheet Shifts` be split into smaller, more focused modules?**
  _Cohesion score 0.060626858842370165 - nodes in this community are weakly interconnected._
- **Why does `Task 3: AppDev PDF` connect `buildProtPdfDoc` to `Shared Utilities`, `Error Logging Client`?**
  _High betweenness centrality (0.065) - this node is a cross-community bridge._
- **Should `Project Folders` be split into smaller, more focused modules?**
  _Cohesion score 0.05574229691876751 - nodes in this community are weakly interconnected._