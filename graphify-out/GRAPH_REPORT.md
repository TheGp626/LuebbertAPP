# Graph Report - LuebbertAPP  (2026-11-30)

## Corpus Check
- 150 files · ~216,313 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 5 file(s) not represented in the graph (top: .css 3, (none) 2)

## Summary
- 2063 nodes · 4571 edges · 111 communities (82 shown, 29 thin omitted)
- Extraction: 92% EXTRACTED · 8% INFERRED · 0% AMBIGUOUS · INFERRED: 360 edges (avg confidence: 0.88)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `df922d15`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- plSaveSheet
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
- App Settings Schema
- App Shell Settings
- plEditRow
- Reminder Edge Function
- Protocol Form Helpers
- Push Subscriptions RLS
- Department Mail Routing
- PIN Login Functions
- Admin KPI Dashboard
- Monthly Billing Summary
- Error Logging Client
- saveProtDraft
- notify-folder/index.ts
- Push Reminder Setup
- Push Notification Functions
- Settings Tab
- renderProtSectionNav
- public.protocols
- Order Staffing Schema
- Today Overview
- Error Inbox Tab
- UI Menus Combobox
- Dashboard Worker Admin
- My Shifts View
- buildProtPdfDoc
- Cost Formulas
- renderDashboardTable
- Order Slot Matching
- Error Reports Schema
- Worker List Management
- Plan Inbox Polling
- Shift Interest Cancellations
- Protocol History Sync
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
- plOpenOther
- Monthly PDF Export
- View-As Role Switch
- Plan PDF Reader
- Protocol Shift Picker
- Problem Report Form
- Draft Plan Schema
- Service Worker Cache
- Changelog Popup
- loadProtFromHistory
- plPlace
- was drin ist
- Plan Inbox Schema
- planer.js
- Role RLS Policies
- Protocol Waivers Schema
- Supabase Client Config
- Shift Role Backup
- plRender
- 20261211_protokoll_verlauf.sql
- pad
- Lübbert App
- 20261204_planung_ein_schalter.sql
- dashboard.js
- plKind
- Lübbert App
- public.ask_log
- frage.js
- loadDashInsights
- 20261030_ordner_auto_loeschen.sql
- pushTo
- saveDashProtEdit
- public.material_pictures
- renderRoleRatesList
- public.push_queue

## God Nodes (most connected - your core abstractions)
1. `saveProtDraft()` - 26 edges
2. `wpMe()` - 25 edges
3. `runDaily()` - 24 edges
4. `_mcRender()` - 23 edges
5. `fetchShiftsNow()` - 21 edges
6. `calcProtCosts()` - 21 edges
7. `saveProtokoll()` - 21 edges
8. `renderProtPersonnel()` - 21 edges
9. `openMaterialCheck()` - 20 edges
10. `renderProtSectionNav()` - 19 edges

## Surprising Connections (you probably didn't know these)
- `E. Betrieb, IT, Datenschutz (Briefing Abschnitt 8, Jennis Mail)` --references--> `gmailConfigured()`  [INFERRED]
  docs/TODO-jenni-briefing-2026-11-30.md → supabase/functions/_shared/gmail.ts
- `Task 4: AppDev mail wording` --references--> `sections()`  [INFERRED]
  docs/superpowers/plans/2026-11-28-appdev-protokoll.md → supabase/functions/send-protocol-mail/mail.mjs
- `Task 7: Table view on wide screens` --references--> `pnTableHtml()`  [INFERRED]
  docs/superpowers/plans/2026-11-25-planen-flow.md → js/planen.js
- `Global Constraints` --references--> `produktSafeUrl()`  [INFERRED]
  docs/superpowers/plans/2026-11-28-material-bilder.md → js/produkte.js
- `3. Quick Einsatz without Bestätigung` --references--> `plEditRow()`  [INFERRED]
  docs/superpowers/specs/2026-11-25-planen-flow-design.md → js/planer.js

## Import Cycles
- None detected.

## Communities (111 total, 29 thin omitted)

### Community 0 - "plSaveSheet"
Cohesion: 0.23
Nodes (12): plLines(), plManualAfter(), plReplacePerson(), plRowKeys(), plRowTime(), plSaveSheet(), plSaveStaff(), plSorted() (+4 more)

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
Cohesion: 0.06
Nodes (59): C. Priorität 2 (Stichtag 01.01.2027, alles nicht gebaut), minorShiftIssues(), mitAddMonths(), mitAdminDeletePhoto(), mitAfterLogin(), mitAfterUserCreated(), mitAssign(), mitAssignTo() (+51 more)

### Community 5 - "Plan Parsing Helpers"
Cohesion: 0.07
Nodes (49): A. Schnelle Fixes (Jennis Mail 29.11.), RFC-5545, nextOwnShift(), planAliasKey(), planBandColor(), planBands(), planCellLines(), planChangedFields() (+41 more)

### Community 6 - "PIN Authentication"
Cohesion: 0.07
Nodes (59): allUsers, authPinMode(), authSessionChanged(), authStartState(), cachedOwnProfile(), closePinSheet(), confirmPinReset(), enforceUI() (+51 more)

### Community 7 - "Material Checklist"
Cohesion: 0.07
Nodes (70): Global Constraints, Material Pictures Implementation Plan, Review Focus, Task 1: Table, rollback, check, Task 2: Pure helpers, Task 3: List, thumbnail and picking sheet, Task 4: Release, closeMaterialCheck() (+62 more)

### Community 8 - "Product Catalog Media"
Cohesion: 0.07
Nodes (56): Anti-goals, Approaches considered, Constraints, Design, Goals, Intent and why, Left to the builder, My calls (change if wrong) (+48 more)

### Community 9 - "Job Orders Board"
Cohesion: 0.08
Nodes (55): Anti-goals (would make this a failure even if it works), Approaches, Calls made while writing (check these), Constraints, Goals, Left to the builder, Non-goals, PLANEN: smooth flow from Auftrag to published week (+47 more)

### Community 10 - "Shared Utilities"
Cohesion: 0.10
Nodes (9): canSeeCosts(), escapeHtml(), jsAttrArg(), pdfPatch(), pdfText(), safeNote(), shiftNetHours(), timeToMins() (+1 more)

### Community 11 - "App Settings Schema"
Cohesion: 0.08
Nodes (25): public.apply_app_settings(), public.apply_app_settings(), public.sees_plan_interest(), public.sees_plan_interest(), public.app_role(), public.app_user_private, public.user_directory(), public.apply_app_settings() (+17 more)

### Community 12 - "App Shell Settings"
Cohesion: 0.09
Nodes (32): addDepartment(), applyTheme(), closeSettingsModal(), closeSigModal(), deleteDepartment(), deptLabel(), exitToMenu(), formatEarnings() (+24 more)

### Community 13 - "plEditRow"
Cohesion: 0.19
Nodes (18): 4. Draft created on open, plAfterPublish(), plCanEdit(), plCanOpen(), plCanPublish(), plCloseSheet(), plDeleteRow(), plDeleteWeek() (+10 more)

### Community 14 - "Reminder Edge Function"
Cohesion: 0.12
Nodes (39): CORS, Db, Input, json(), runDaily(), runEvening(), runHoursCheck(), shiftDate() (+31 more)

### Community 15 - "Protocol Form Helpers"
Cohesion: 0.10
Nodes (28): loadProtDraft(), protAddPhotos(), protDraftBelongsTo(), protDriverBusyCount(), protDriverSame(), protFilterScope(), protGuessVehicleType(), protIsMine() (+20 more)

### Community 16 - "Push Subscriptions RLS"
Cohesion: 0.09
Nodes (21): public.auth_user_set_display_name(), public.pin_register_failure(), app_users_pl_guard, public.app_users_pl_guard(), app_users_pl_guard, public.app_users_pl_guard(), public.register_push_subscription(), public.renew_calendar_token() (+13 more)

### Community 17 - "Department Mail Routing"
Cohesion: 0.09
Nodes (37): AREA_LABELS, AREA_ORDER, buildDepartmentBody(), buildDepartmentSubject(), DEFAULT_ROUTES, DEPARTMENT_EMAIL_RE, departmentFeedback(), departmentRecipient() (+29 more)

### Community 18 - "PIN Login Functions"
Cohesion: 0.07
Nodes (40): dedupeShifts(), parseToken(), windowStart(), CORS, CORS, json(), serverError(), CORS (+32 more)

### Community 19 - "Admin KPI Dashboard"
Cohesion: 0.16
Nodes (26): adminBindChart(), adminDelta(), _adminDeltaHtml(), adminFmtNum(), adminFourthKpiHtml(), adminHashFor(), _adminIsAdmin(), adminIsPatryk() (+18 more)

### Community 20 - "Monthly Billing Summary"
Cohesion: 0.16
Nodes (24): dashBillingCutoff(), dashBillingRange(), dashBookMonth(), dashCloseKeys(), dashLoadMonthSummary(), dashLoadTracking(), dashMayApprove(), dashMayBook() (+16 more)

### Community 21 - "Error Logging Client"
Cohesion: 0.17
Nodes (23): breadcrumb(), deviceString(), _errEnqueue(), _errInit(), errorContextSnapshot(), errorFingerprint(), errQueuePut(), _errQueueRead() (+15 more)

### Community 22 - "saveProtDraft"
Cohesion: 0.13
Nodes (27): addProtPersonnel(), addProtTransport(), calcProtCosts(), growProtText(), initProtokoll(), onProtDriverName(), onProtPersonnelName(), openProtCostSheet() (+19 more)

### Community 23 - "notify-folder/index.ts"
Cohesion: 0.26
Nodes (7): CORS, buildFolderPushes(), ddmm(), pgUuidArray(), SETTINGS_DEFAULTS, withDefaults(), loadSettings()

### Community 24 - "Push Reminder Setup"
Cohesion: 0.21
Nodes (22): enablePushReminders(), erFolderProjectNo(), erJobForShift(), erPickFolder(), erPickJob(), erPickShift(), erPlanLocation(), erPlanShifts() (+14 more)

### Community 25 - "Push Notification Functions"
Cohesion: 0.11
Nodes (17): chunk(), dueFolderTrees(), hasUpcomingJob(), pathsNotIn(), storagePaths(), CORS, CORS, ALERT_STATUSES (+9 more)

### Community 26 - "Settings Tab"
Cohesion: 0.18
Nodes (25): addVehicleRateRow(), appSetting(), appSettingsFromCache(), changedSettings(), loadAppSettings(), _readSettingsForm(), readVehicleRates(), renderSettingsTab() (+17 more)

### Community 27 - "renderProtSectionNav"
Cohesion: 0.11
Nodes (28): AppDev Protocol Implementation Plan, Global Constraints, Review Focus, Task 1: Gate and Aktion option, Task 2: Reduced form, Task 4: AppDev mail wording, Task 5: Release prep, protAppDevAllowed() (+20 more)

### Community 28 - "public.protocols"
Cohesion: 0.11
Nodes (18): protocols_job_no_idx, protocols_side_of_idx, public.shifts_side_guard(), shifts_side_guard, department_mail_log_protocol_idx, department_mail_log_sent_at_idx, public.department_mail_log, public.shifts_overlap_guard() (+10 more)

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
Cohesion: 0.35
Nodes (11): Task 3: AppDev PDF, buildProtPdfDoc(), getEffectivePersonnelRate(), pdfStr(), protAppDevPdf(), protBasePos(), protCostLines(), protDriverCost() (+3 more)

### Community 36 - "Cost Formulas"
Cohesion: 0.11
Nodes (24): Annahmen und Grenzen dieser Liste, B. Priorität 1 bis zur Freigabe (07.–11.12.), D. Priorität 3 (Januar bis Frühjahr), E. Betrieb, IT, Datenschutz (Briefing Abschnitt 8, Jennis Mail), F. Nicht-Code, Lübbert App: Aufgabenliste (Stand 30.11.2026), Regeln für den Bearbeiter (aus CLAUDE.md), agencyRate() (+16 more)

### Community 37 - "renderDashboardTable"
Cohesion: 0.16
Nodes (15): dashMonthStats(), dashNachkalk(), dashNkEuro(), dashNkHours(), dashNkJobHtml(), dashNkRowHtml(), dashProtMatches(), dashProtToEntry() (+7 more)

### Community 38 - "Order Slot Matching"
Cohesion: 0.25
Nodes (12): ordAssignedIds(), ordAttachSlots(), ordCanApply(), ordMatchSlot(), ordPhaseFits(), ordShiftRange(), ordSlotDate(), ordSlotVenue() (+4 more)

### Community 39 - "Error Reports Schema"
Cohesion: 0.23
Nodes (9): app_errors_last_seen_idx, bug_reports_created_idx, public.app_error_rate, public.app_error_rate_ok(), public.app_error_users, public.app_errors, public.bug_reports, public.log_error() (+1 more)

### Community 40 - "Worker List Management"
Cohesion: 0.20
Nodes (14): dashGroupLabel(), dashInactiveHtml(), dashIsFest(), dashMayManageStaff(), dashMayResetPin(), dashResetWorkerPin(), dashSelectedWorker(), dashWorkerList() (+6 more)

### Community 41 - "Plan Inbox Polling"
Cohesion: 0.22
Nodes (8): authPassed(), isPdf(), MAX_PDF_BYTES, parseAllowed(), pickPlanPdfs(), senderAllowed(), storagePath(), CORS

### Community 42 - "Shift Interest Cancellations"
Cohesion: 0.22
Nodes (10): plan_shift_interest_user_id_idx, public.plan_shift_interest, plan_shift_interest_decided, public.order_applications_decided(), plan_cancellations_decided, plan_cancellations_decided_by_idx, plan_cancellations_replacement_user_id_idx, plan_cancellations_user_id_idx (+2 more)

### Community 43 - "Protocol History Sync"
Cohesion: 0.18
Nodes (16): deleteProtHistory(), mailProtokoll(), markProtMailed(), mergeProtHistory(), protAlreadyMailed(), protArchiveShrink(), protKeepOnLogout(), protLogoutCleanup() (+8 more)

### Community 44 - "ask-shift/index.ts"
Cohesion: 0.33
Nodes (7): askLabel(), askPush(), askRef(), MAX_ASKS_PER_HOUR, mayAsk(), mayBeAsked(), CORS

### Community 45 - "saveProtokoll"
Cohesion: 0.15
Nodes (17): protAttendanceRows(), protCanRateStaff(), protFindDuplicate(), protJobNo(), protJobNoValid(), protLongerThanAl(), protMinorWarnings(), protMissingRatingComments() (+9 more)

### Community 46 - "planen.js"
Cohesion: 0.07
Nodes (54): Task 4: Quick Einsatz, duplicate, Woche vorbereiten, Task 5: Draft on open, Planung sets MA numbers, Task 6: Publish inside PLANEN, initPlanen(), pnAlertsHtml(), pnAsked(), pnAskRef(), pnAskTarget() (+46 more)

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
Cohesion: 0.27
Nodes (6): public.fits_plan_slot(), order_checks_plan_date_idx, order_checks_stamp, order_checks_updated_by_idx, public.order_check_mine(), public.order_checks

### Community 52 - "renderProtPersonnel"
Cohesion: 0.22
Nodes (16): protAttLabel(), protClampPause(), protExtendedPause(), protMinor(), protPauseHint(), protPauseHintText(), protPauseMin(), protPersonSummary() (+8 more)

### Community 53 - "Auth Display Names"
Cohesion: 0.28
Nodes (6): app_users_sync_display_name, auth_user_set_display_name, public.app_users_sync_display_name(), public.login_names(), public.pin_lockouts, public.pin_reset_log

### Community 54 - "plOpenOther"
Cohesion: 0.22
Nodes (10): plFilled(), plIsDriver(), plKindOfColor(), plOpenOther(), plOpenSlots(), plRowsFromPlan(), plSeed(), plSetOpen() (+2 more)

### Community 55 - "Monthly PDF Export"
Cohesion: 0.28
Nodes (9): dashBuildMonthWeeks(), dashCompressSigs(), dashDe(), dashDownload(), dashDrawMonth(), dashMonthCsv(), exportDashboardMonthlyPDF(), exportDashboardMonthlyPDFRun() (+1 more)

### Community 56 - "View-As Role Switch"
Cohesion: 0.44
Nodes (8): openViewAsMenu(), setViewAs(), viewAsApply(), viewAsChip(), viewAsEffective(), viewAsIsAdmin(), viewAsReal(), viewAsStored()

### Community 57 - "Plan PDF Reader"
Cohesion: 0.43
Nodes (6): _planApply(), _planHex(), _planMul(), _planReadPages(), _planShapes(), readPlanPdf()

### Community 58 - "Protocol Shift Picker"
Cohesion: 0.29
Nodes (10): clearProtForm(), protIsBlank(), protPickManual(), protPickOrder(), protPickShift(), protPickWindow(), protRenderPick(), protRenderRestart() (+2 more)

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
Cohesion: 0.20
Nodes (10): clearProtSig(), fetchAppUsers(), initProtSig(), loadProtFromHistory(), populateAlPlSelects(), protPdfFileName(), protPersonOptionsHtml(), protServerSignature() (+2 more)

### Community 64 - "plPlace"
Cohesion: 0.17
Nodes (22): plAddPerson(), plCancelDone(), plCancelDrop(), plCandidates(), plDraftSync(), plMeldungSet(), plMeldungTargets(), plPickedRole() (+14 more)

### Community 65 - "was drin ist"
Cohesion: 0.17
Nodes (12): 🛡️ Admin-Seite (nur Admin), 🧩 Besetzungsplaner (testversion), 📊 Dashboard (AL, PL, Buchhaltung, Admin), 🔔 Erinnerungen, ⚙️ Optionen, 📦 Produktdatenbank, 📁 Projektordner, 📋 Protokoll (+4 more)

### Community 66 - "Plan Inbox Schema"
Cohesion: 0.83
Nodes (3): plan_inbox_handled_by_idx, plan_inbox_status_idx, public.plan_inbox

### Community 67 - "planer.js"
Cohesion: 0.13
Nodes (20): plAddDays(), plApplied(), plAppliedFor(), plBounds(), plDayShort(), plExportPdf(), plIso(), plMonday() (+12 more)

### Community 74 - "plRender"
Cohesion: 0.13
Nodes (22): Review Focus, Task 1: Migration `20261205_planen_flow`, Task 2: Every Auftrag phase reaches PLANEN ("MA?"), Task 3: Auftrag sync with hand-edit protection, Task 7: Table view on wide screens, 1. Every Auftrag phase reaches PLANEN, 2. Auftrag sync with hand-edit protection, 3. Quick Einsatz without Bestätigung (+14 more)

### Community 76 - "20261211_protokoll_verlauf.sql"
Cohesion: 0.23
Nodes (8): log_protocol_change, protocol_changes_protocol, protocols_drop_changes, protocols_first_mail, public.log_protocol_change(), public.protocol_changes, public.protocols_drop_changes(), public.protocols_first_mail()

### Community 88 - "pad"
Cohesion: 0.22
Nodes (10): currentWeekVal(), fmtDate(), fmtDateFull(), getBillingKeyForDate(), getBillingPeriodLabel(), getMondayFromWeekVal(), getMonthKeyFromWeek(), localDateStr() (+2 more)

### Community 90 - "Lübbert App"
Cohesion: 0.22
Nodes (9): loadLib(), needLib(), showToast(), easter egg, für entwickler, login, Lübbert App, sicherheit (+1 more)

### Community 92 - "dashboard.js"
Cohesion: 0.09
Nodes (38): addDashPeShift(), addDashProtTransport(), dashboardCurrentShifts, dashboardProtocols, dashboardWorkers, dashChangeLines(), dashChangeSubject(), dashChangeVal() (+30 more)

### Community 93 - "plKind"
Cohesion: 0.25
Nodes (9): Global Constraints, plAttachJob(), plAttachPlan(), plForInsert(), plKind(), plKindTag(), plUntouchedJobRow(), plWithout() (+1 more)

### Community 94 - "Lübbert App"
Cohesion: 0.33
Nodes (5): Branches, builds, databases, Checking the UI (keep image tokens low), Database queries (keep answers small), graphify, Lübbert App

### Community 97 - "public.ask_log"
Cohesion: 0.33
Nodes (7): ask_log_asked_by_idx, protocols_mark_edited, public.ask_log, public.protocols_mark_edited(), public.answer_ask(), public.ask_answers(), public.my_open_asks()

### Community 98 - "frage.js"
Cohesion: 0.70
Nodes (4): frageAnswer(), frageCheck(), frageMeldung(), frageShow()

### Community 101 - "loadDashInsights"
Cohesion: 0.27
Nodes (11): dashBees(), dashEligible(), dashInactive(), dashIsNightShift(), dashNightRanking(), dashNoNight(), dashPersonBtn(), dashShiftDate() (+3 more)

### Community 105 - "pushTo"
Cohesion: 0.36
Nodes (6): flushPushQueue(), pushTo(), berlinHourOf(), isQuietHour(), QUIET_FROM, QUIET_TO

### Community 106 - "saveDashProtEdit"
Cohesion: 0.10
Nodes (26): calcDashProtTotal(), closeDashProtEdit(), dashAbsentRows(), dashAttendanceOf(), dashAttKey(), dashEditedHtml(), dashNkTransportCost(), dashPaintPhotos() (+18 more)

### Community 107 - "public.material_pictures"
Cohesion: 0.60
Nodes (3): material_pictures_linked_by_idx, material_pictures_product_idx, public.material_pictures

### Community 108 - "renderRoleRatesList"
Cohesion: 0.32
Nodes (8): addRoleRateRow(), dashRoleOptions(), dashRoleRowAuto(), dashSyncInternal(), openEditWorker(), removeRoleRateRow(), renderRoleRatesList(), updateRoleRateRow()

## Knowledge Gaps
- **2 isolated node(s):** `RFC-5545`, `RFC-5545`
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 290 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **29 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `Task 3: AppDev PDF` connect `buildProtPdfDoc` to `Shared Utilities`, `renderProtSectionNav`, `Error Logging Client`?**
  _High betweenness centrality (0.098) - this node is a cross-community bridge._
- **What connects `RFC-5545`, `RFC-5545` to the rest of the system?**
  _2 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `wochenplan.js` be split into smaller, more focused modules?**
  _Cohesion score 0.050628610261637785 - nodes in this community are weakly interconnected._
- **Why does `shiftNetHours()` connect `Shared Utilities` to `buildProtPdfDoc`?**
  _High betweenness centrality (0.091) - this node is a cross-community bridge._
- **Should `Timesheet Shifts` be split into smaller, more focused modules?**
  _Cohesion score 0.060626858842370165 - nodes in this community are weakly interconnected._
- **Why does `B. Priorität 1 bis zur Freigabe (07.–11.12.)` connect `Cost Formulas` to `pushTo`?**
  _High betweenness centrality (0.078) - this node is a cross-community bridge._
- **Should `Project Folders` be split into smaller, more focused modules?**
  _Cohesion score 0.05574229691876751 - nodes in this community are weakly interconnected._