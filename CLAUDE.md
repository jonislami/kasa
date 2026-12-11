# Kasa – udhëzime për Claude Code

**Kasa** është një platformë për biznese në Kosovë: arka/shitja (POS), produktet dhe shërbimet, stoku,
raportet, printeri termik me Bluetooth dhe fiskalizimi në ATK (SEF). Një kod i vetëm që punon si:
- **faqe web / PWA** (shfletuesi),
- **program për Windows** (.exe, Electron),
- **aplikacion Android** (APK + Play Store) dhe **iPhone/iPad** (App Store), me Capacitor.

Një aplikacion dhe një databazë për shumë biznese (multi-tenant). Çdo biznes ka një **lloj** që zgjidhet kur
krijohet dhe **nuk ndryshohet më**:

| Lloji | Kodi | Çka e dallon |
|---|---|---|
| Market | `market` | barkod, peshë (kg), stok |
| Kafiterie / Restorant | `restaurant` | tavolina, porosi, kuzhinë/bar, receta |
| Barnatore | `pharmacy` | seri (lot) + afat skadimi, FEFO |
| Butik / Veshje & Këpucë | `boutique` | variante (madhësi × ngjyrë), etiketa |
| Sallon / Shërbime | `salon` | shërbime pa stok, punëtorë me komision, termine |

Dizajni, përdoruesit/PIN-et, arka, printeri, raportet dhe fiskalizimi janë të përbashkëta; modulet dhe termat
ndryshojnë sipas llojit (regjistri te `src/lib/business.ts`).

## Stack-u
- Vite + React 18 + TypeScript (strict), Tailwind CSS, React Router
- Supabase: Auth, Postgres, RLS, RPC (funksione SQL), Edge Functions – klienti `@supabase/supabase-js`
- TanStack Query për leximin/ruajtjen; kopje lokale (offline) për arkën
- PWA (vite-plugin-pwa)
- Printimi: Web Bluetooth + ESC/POS; rezervë `window.print()` 80mm
- Deploy: Vercel (nga GitHub) për web-in
- **Windows:** Electron + electron-builder (instalues NSIS `.exe`), përditësim automatik me electron-updater nga
  GitHub Releases. Chromium-i i Electron-it lejon Web Bluetooth (me `select-bluetooth-device`) dhe Web Serial/USB.
- **Android / iOS:** Capacitor (`android/`, `ios/`), Bluetooth me `@capacitor-community/bluetooth-le`. iOS ndërtohet
  në Mac me llogari Apple Developer.

## Aplikacionet që shkarkohen (SEF)
ATK kërkon që SEF të instalohet në pajisje, ta mbajë çelësin privat të sigurt dhe të përditësohet. Prandaj:
- Pjesa që varet nga pajisja kalon përmes një shtrese të vetme `src/lib/device/` me tri zbatime
  (`web`, `electron`, `capacitor`) dhe zgjedhje automatike:
  - **çelësi i ATK-së:** web → WebCrypto jo i eksportueshëm + IndexedDB; Windows → DPAPI/safeStorage i Electron-it;
    Android → Keystore; iOS → Keychain/Secure Enclave. Çelësi nuk del kurrë nga pajisja.
  - **printeri:** Web Bluetooth (web/Windows), BLE plugin (Android/iOS), USB/Serial (Windows).
  - **ruajtja offline e enkriptuar** e kuponëve.
  - **ID e pajisjes** (lidhja me arkën dhe POS ID-në e ATK-së).
- Kodi i ndërfaqes është i njëjti; asnjë `if (electron)` jashtë `src/lib/device/`.
- Faqja e internetit ka `/shkarko`: Windows (.exe nga GitHub Releases), Android (Play Store + APK), iPhone (App
  Store) dhe "Përdore në shfletues".
- **Programi SEF (i instaluar) vetëm shet dhe printon** (`isSefApp` te `src/lib/device/`): aktivizohet njëherë me
  çelës `KASA-XXXX-XXXX-XXXX` që e gjeneron admini i platformës (`activation_keys`, 0030, një pajisje për çelës),
  pastaj vetëm hyrje me PIN; çdo rol merr panelin e punëtorit. Përjashtim: pronari/menaxheri me PIN ka butonin
  "+" në arkë për të shtuar produkt (`QuickProductDialog`, `profile.actual_role`). Stoku, PIN-et, raportet → web.
- **Aplikacioni web nuk shet** (`SefOnly` te `src/app/routes.tsx`): arka, kthimet, porositë e tavolinave dhe kuzhina
  janë vetëm në programin SEF. Web-i: menaxhim (produktet, stoku, punëtorët/PIN-et, raportet, puna, cilësimet), hyrje
  vetëm me email; llogaritë `worker` nuk hyjnë në web.
- Versioni i aplikacionit (`package.json`) shfaqet te Cilësimet dhe dërgohet me çdo kupon fiskal; çdo version i ri
  që prek fiskalizimin njoftohet te ATK para publikimit.

## Rolet dhe qasja
- **Admini i platformës** (tabela `platform_admins`): sheh të gjitha bizneset te `/platforma`, krijon biznes të ri
  bashkë me llogarinë e pronarit (email + fjalëkalim) përmes Edge Function `platform-admin`, çaktivizon biznese,
  vendos fjalëkalim të ri për pronarin. Nuk sheh të dhënat e brendshme të bizneseve të tjera.
- Brenda biznesit: `admin` (pronari), `manager`, `worker` (punëtori: arkëtar, kamarier, berber, farmacist…).
- **Çdo biznes ka dy panele të ndara:**
  - **Paneli i adminit** (admin/manager): sheh gjithçka të biznesit – shtimin dhe ndryshimin e produkteve/shërbimeve
    dhe çmimeve, stokun, raportet, fitimin, përdoruesit, cilësimet – dhe **punën e çdo punëtori**: shitjet dhe
    shërbimet që ka kryer, faturat, anulimet/kthimet, terminet, komisionin, orët e hyrjes/daljes, sipas ditës ose
    periudhës (faqja `/puna`).
  - **Paneli i punëtorit**: vetëm sa i duhet për të kryer punën – arka/shitja (ose porositë te restoranti, terminet e
    veta te salloni), lista e punës së vet të sotme (shitjet/shërbimet, totali, komisioni i vet), printeri.
    **Nuk shton e nuk ndryshon produkte, çmime apo stok**, nuk sheh çmimet e blerjes, fitimin, raportet e biznesit
    as punën e punëtorëve të tjerë. Anulimi/kthimi kërkon miratimin e adminit (PIN i menaxherit).
  - Kufizimet zbatohen në databazë (RLS + RPC), jo vetëm duke fshehur butonat.
- **Kontabilisti** (`accountant`, Faza 6b): llogarinë e krijon admini i platformës; punon me programin e veçantë
  **Kasa Kontabilist** (`kontabilist.html`, `src/kontabilist/`) me shumë klientë, edhe jashtë Kasës (`acc_clients`,
  `acc_documents`). Lidhja me një biznes në Kasa: pronari e shton me email (`add_accountant_by_email`) ose
  kontabilisti kërkon me NUI dhe pronari e miraton (`business_members` + biznesi aktiv). Vetëm lexim: shitjet, anulimet,
  kthimet, stoku, raportet, TVSH-ja, eksporti. Nuk sheh punëtorët/PIN-et, arkat, pajisjet, çelësat e ATK-së,
  përdoruesit, cilësimet; nuk shet. Pronari ia heq qasjen kur të dojë.
- **ATK – kategoritë dhe njësitë (0032):** listat zyrtare fikse te `src/lib/atk/catalog.ts` (pa faqe, pa ndryshim).
  Kasa: `products.atk_type` vendoset vetë sipas llojit të biznesit (trigger) dhe dërgohet si `CouponItem.Type`;
  njësitë dërgohen me kodet zyrtare (CP, KGN, PK, LTR – `src/lib/units.ts`).
- **Kontabilisti – ATK (0032):** skanimi me AI në 4 lloje (`acc_scans.scan_kind`); librat e shitjes/blerjes shkarkohen
  si skedari origjinal i ATK-së (`public/atk/*.xlsx`) i mbushur me të dhëna (`atkXlsx.ts`), me/jo TVSH sipas biznesit
  (kontroll: `scripts/books-preview.ts`); "Lista e pagave dhe kontributeve" (.xls) dhe "Formulari WR" (.xlsx) mbushen
  në kopje të shabllonëve origjinalë `public/atk/lista_pagave.xls`, `formulari_wr.xlsx` (`atkForms.ts`, `cfb.ts`; kontroll:
  `scripts/atk-forms-preview.ts`); HR: punonjësit, historiku, vijueshmëria, pushimet, kontrata/vendimi/raporti.
- **Kontabilisti – fatura sipas TVSH-së (0061):** firma jo në TVSH lëshon "Faturë shitjeje pa TVSH" (pa nr. TVSH, norma, përmbledhje; shënimi "Shitësi nuk është i regjistruar për TVSH") dhe s'ka "Deklarata e TVSH-së" as "TVSH sipas normave" (`menuShows`); firma në TVSH lëshon "Faturë tatimore" sipas neneve 45/46 të Ligjit 05/L-037 (data e furnizimit/paradhënies, për çdo rresht baza-norma-TVSH, përmbledhja për normë, neni i lirimit 27/28/31–33, ngarkesa e kundërt neni 52). Statusi ruhet në dokument (`seller_vat`), logjika te `invoiceVat.ts`; kontroll: `scripts/invoice-a4-preview.tsx`.
- **Kontabilisti – rolet dhe lejet e ekipit (0065, `perms.ts`, `MemberPerms.tsx`):** anëtari merr një ose disa departamente
  (Zyra e financave, Arkëtarët, Personeli, Shitja) që përzgjedhin lejet, pastaj admini shton/heq leje për veprim (`acc_permissions`,
  `acc_member_perms`, `acc_member_perms_save`). Pa rresht = qasje e plotë si më parë; admini ka gjithçka. Databaza kontrollon çdo shkrim
  (`_acc_perm_guard` në tabelat e librave), leximin (RLS + kontroll në RPC-të e leximit nga `acc_perm_rpc`) – **kur rikrijohet një RPC e
  listuar te `acc_perm_rpc`, thirr `select public._acc_apply_rpc_perms();` në fund të migrimit**. Menyja dhe butonat: `menuShows`/`useCan`.
  Arka: çdo lëvizje kesh ka arsyen dhe punëtorin përgjegjës (`acc_transactions.person`); historiku (`acc_activity`) ruan kush/kur.
- **Kontabilisti – "Puna e sotme" (0067, `TodayWork.tsx`, `today.ts`):** në krye të faqes së parë (të gjitha kompanitë) dhe të
  Panelit të kompanisë: 4 tregues (Për arkëtim, Për pagesë, Afate këtë javë, Dokumente për kontroll) + lista kompania/detyra/përgjegjësi
  (`acc_member_clients`)/afati/veprimi, filtra sipas kompanisë dhe punëtorit. `acc_today_work` (arkëtime/pagesa, blerje pa NUI ose pa numër);
  afatet, detyrat, kërkesat nga RPC-të ekzistuese. "Plotëso NUI" → `blerjet?fix=nui&doc=…&back=1` hap redaktorin dhe kthehet pas ruajtjes.
  Statusi i pagesës kudo me `payState` (neutral para afatit, e kuqe "Me vonesë", e gjelbër e paguar). Tabela vjetore është te "Pasqyra e periudhës".
  "Të preferuarat" (deri 5 faqe) ruhen për përdorues në shfletues (`acc.nav.favs.<uid>`).
- **Kontabilisti – "Kontrata dhe faturimi" (`ContractBilling.tsx`, `officeBilling.ts`, faqja "Kontrata, detyrat, kërkesat" e kompanisë,
  vetëm admini i zyrës):** zyra i faturon kompanisë klient – tarifa mujore, shërbimet në tarifë/veçmas, punët shtesë të miratuara, faturimi
  i ardhshëm, fatura e fundit, borxhi; "Lësho faturën" = `acc_office_billing_issue(muaji, [klienti])` (i njëjti faturim si për të gjitha):
  tarifa + puna si rreshta të veçantë; muaji (indeksi unik klient+periudhë) dhe puna (`invoice_id`) faturohen vetëm një herë. Përdor RPC-të e 0062.
- **Kontabilisti – blerja + hyrja në depo në një hap (0068):** "Regjistro edhe hyrjen në depo" te redaktori i blerjes (me artikuj)
  dhe te konfirmimi i skanimit (aktive vetë për mallra) → pas ruajtjes hapet `InvoiceStockDialog`: çdo rresht lidhet me artikull ekzistues
  ose krijon të ri, "Cakto çmimin" për artikujt e rinj pa çmim shitjeje. Shërbimet (`isServiceLine`: kategoria ATK, njësia e kohës, fjalët)
  mbeten jashtë; rreshti hyn një herë (`acc_stock_post_doc` kyç faturën + indeksi unik `doc_line_id`; skanimi/arka një herë për faturë).
  "Copë në pako" (0069, `piecesPerPack`): rreshti i blerë me pako/kuti hyn me copë (sasia × copët, kosto ÷ copët, artikulli i ri me njësinë copë);
  plotësohet vetë nga emri ("1/24", "12/1", "6x1.5L"); faturat me rreshta kërkojnë 0069 (`unit_cost` te `acc_stock_post_doc`, `doc.unit_cost_ok`).
- **Kontabiliteti i zyrës (0062) u hoq nga programi** me kërkesë të përdoruesit (faqja `/kontabiliteti` ridrejtohet te `/`;
  pa kontrata, punë të kryera, faturim të klientëve, shpenzime, libra të zyrës). Tabelat/funksionet e 0062 mbeten në databazë.
- **Kontabilisti – puna e përditshme (0063, `daily.ts`):** fatura e blerjes (edhe e skanuar) → stok: te kompania e lidhur
  me Kasën hyrje e konfirmuar në `stock_entries` (`acc_kasa_stock_entry`, një herë për faturë: `acc_doc_id` + nr. fature/furnitori;
  produktet e reja shtohen në katalog; i vetmi shkrim i kontabilistit në Kasë, jo asistenti), përndryshe inventari i kompanisë
  (`acc_stock_in_from_doc`). Fatura e shitjes: kërkim artikulli (`ItemPicker`). WR për muaj (`acc_wr_forms`, bartet te muaji
  tjetër). Automjetet (`acc_vehicles`, `acc_vehicle_services`, afatet). Saldot e partnerëve për periudhë (`acc_partner_balances`), edhe "Klient + furnitor (neto)"; kartela e partnerit
  që është klient dhe furnitor: si klient / si furnitor / neto (0064, `opening_sale`/`opening_purchase`).
  Fotografia ngarkohet edhe te forma e punonjësit (i ri ose ekzistues). Dosja e punonjësit (`acc_employee_files`, qasja all/accountants/admin edhe në storage). "Dërgo me email" faturën e shitjes me
  PDF (acc-notify `sales_invoice`, `acc_email_log`).
- Çdo shitje, rresht fature, termin dhe veprim ruan `worker_id`, që admini ta shohë punën për punëtor.
- **Arkat (0051–0052):** biznesi paguan për çdo arkë të lidhur me ATK-në (licenca = numri i arkave). Me aprovim krijohet
  një arkë për njësi; arka shtesë kërkohet nga pronari për një njësi dhe e aktivizon admini i platformës. Çdo pajisje SEF
  i takon një arke (pa arkë nuk shet). Qasja e punëtorëve caktohet për arkë (`registers.workers_restricted` +
  `register_workers`); pronari/menaxheri hyjnë në çdo arkë. Disa punëtorë në një arkë, secili me PIN-in e vet.
- Punëtorët hyjnë me **PIN 4-shifror** (Edge Function `pin-login`, bcrypt, bllokim pas 5 gabimeve). Pajisja lidhet
  me biznesin kur menaxheri hyn njëherë me email.

## Siguria e të dhënave (e detyrueshme)
- Çdo tabelë e biznesit ka `business_id uuid not null default current_business_id()` dhe RLS
  `business_id = current_business_id()`. Asnjë tabelë pa RLS.
- `current_business_id()` kthen biznesin e përdoruesit vetëm nëse biznesi është aktiv.
- Stoku, shitjet, anulimet dhe kthimet ndryshojnë **vetëm përmes RPC** (`security definer`) që kontrollojnë
  biznesin dhe shkruajnë `stock_movements`.
- Shitjet janë **të pandryshueshme**: pa UPDATE/DELETE nga klienti; korrigjimi bëhet me kupon anulimi/kthimi që
  i referohet origjinalit.
- `service_role` përdoret vetëm brenda Edge Functions, asnjëherë në klient.
- Regjistri i veprimeve (`audit_log`, vetëm-shtim): hyrje, shitje, anulim, kthim, ndryshim çmimi/cilësimesh.

## Dizajni (burimi i së vërtetës)
- `design/screenshots/*.png` dhe `design/html/*.html` – pamjet e marketit (arka, produktet, stoku, cilësimet,
  login, fatura). I njëjti stil vlen për të gjitha llojet; ekranet e reja ndërtohen me të njëjtët komponentë.
  Ktheji në React + Tailwind, mos e kopjo HTML-në.
- Ekranet `M-*` janë për telefon (390px). Një aplikacion responsive: nën `md` (768px) menuja poshtë (tab bar),
  mbi `md` sidebar i errët.
- Të dhënat në dizajn janë shembuj.

### Tokenat (`tailwind.config.ts`)
| Emri | Vlera | Përdorimi |
|---|---|---|
| brand-900 | #10241B | sidebar, header i errët |
| brand-800 | #1B3A2C | hover në sidebar |
| brand-600 | #0E6B4E | butoni kryesor, linqe, aktive |
| brand-400 | #3FBF86 | logo |
| brand-100 | #E3F1EA | sfond aktiv |
| ink | #14201A | teksti kryesor |
| muted | #56645C | teksti dytësor |
| line | #E2E7E3 | kufijtë e kartave |
| field | #CBD5CE | kufijtë e input-eve |
| bg | #F4F6F3 | sfondi i faqes |
| warn-700 / warn-100 | #9A3412 / #FFEDE0 | stok kritik, gabime |
| amber-700 / amber-100 | #854D0E / #FEF3C7 | stok i ulët, paralajmërime |
| bt-600 | #1D4ED8 | butonat e Bluetooth |

- Shkronja: Inter (400/500/600/700); fatura (ekran, printim nga dritarja, PDF): Lato 8 pt në 72 mm (si kuponët SEF që i njeh ATK). Shifrat: `tabular-nums`.
- Radius: kartat 14px, butonat/input 10–12px. Lartësia minimale e butonave 44px. Ikonat: lucide-react (stroke 2).

### Telefoni (mësime nga versioni i parë)
- Viewport pa zmadhim (`maximum-scale=1`), input-et 16px nën `md`, `touch-action: manipulation`,
  `overscroll-behavior: none`, `overflow-x: clip` (jo `hidden`, që `sticky` të punojë).
- Shirit i errët fiks pas orës/baterisë (`env(safe-area-inset-top)`), përmbajtja fillon poshtë tij.
- iPhone/Safari nuk ka Web Bluetooth: mesazh i qartë + printim nga shfletuesi.

## Rrugët
| Rruga | Ekrani |
|---|---|
| `/` | pa hyrje: faqja e internetit (prezantimi + "Hyr"); me hyrje: Paneli |
| `/login` | email+fjalëkalim (pronar/menaxher) ose PIN (arkëtar) |
| `/arka` | Arka / Shitja |
| `/produktet` | Produktet / Menuja / Barnat / Artikujt / Shërbimet (sipas llojit) |
| `/stoku` | Hyrjet, historiku, lëvizjet, inventarizimi, furnitorët |
| `/raportet` | Raportet (admin) |
| `/puna` | admin: puna e çdo punëtori; punëtori: puna e vet e sotme |
| `/regjistri` | Regjistri i veprimeve: web-i e shfaq (admin/menaxher); CSV + PDF ("Raporti i auditit") vetëm nga SEF-i, me PIN të pronarit/menaxherit |
| `/terminet` | vetëm Sallon |
| `/tavolinat` | vetëm Restorant |
| `/cilesimet` | Cilësimet |
| `/platforma` | vetëm admini i platformës |
| `/fiskalizimi` | admin: hapat e ATK-së, arkat (POS ID, versioni, parë së fundi), kodet e regjistrimit |
| `/shkarko` | publike: shkarkimi për Windows, Android, iPhone |
| fatura e printuar | Fatura.png (80mm / 58mm) |

## Rregullat e biznesit
- Valuta EUR, 2 decimale. Çmimet e shitjes **me TVSH të përfshirë**. Baza = bruto / (1 + norma).
- Normat dhe shkronjat sipas ATK-së: **E = 18%, D = 8%, C = 0%, A = e liruar**. TVSH llogaritet një herë për
  normë mbi shumën bruto të asaj norme (si në faturë). Fatura shfaq ndarjen sipas normës.
- Marzha = (çmimi i shitjes − çmimi i blerjes) / çmimi i shitjes.
- Stok i ulët: `stock <= min_stock` (vetëm kur `min_stock > 0`); kritik: `stock <= min_stock / 2`.
  Shërbimet nuk kanë stok dhe nuk dalin në paralajmërime.
- Njësitë: copë, kg, pako, litër… (kg, metër, orë etj. lejojnë deri 4 decimale – 0056); lidhen me kodet e ATK-së.
- Çmimi për njësi deri 4 decimale (`formatPrice`); totalet, zbritjet, pagesat dhe TVSH-ja me 2.
- Numri i faturës: për biznes, rritet automatikisht (rresht i kyçur në `businesses`), shfaqet si `#00487`;
  plus numri ditor. Shitjet offline marrin numër të përkohshëm `OFF-…` dhe çelës idempotence (`client_id`).
- Pagesat: kesh, kartelë, të kombinuara; kusuri. Zbritje për artikull dhe për nëntotal.
- Kuponi fiskal: deri në Fazën e fiskalizimit fatura shënohet "Kupon jo-fiskal"; struktura e të dhënave
  ndërtohet që në fillim sipas ATK-së (shih `docs/atk/`).

## Fiskalizimi (ATK – SEF)
- Referencat: `docs/atk/` (Udhëzimi Administrativ 01/2026, specifikat nga github.com/fiskalizimi,
  `models.proto`, faqet e kërkesave teknike, shënimet).
- Çdo arkë: çelës ECDSA P-256 **jo i eksportueshëm** në pajisje (WebCrypto + IndexedDB), certifikatë nga ATK.
- PosCoupon + CitizenCoupon → protobuf → base64 → SHA-256 → ECDSA → dërgim **para printimit**; QR =
  `base64(CitizenCoupon)|nënshkrimi`. Çmimet ×10000, totalet ×100.
- Offline: kuponi nënshkruhet në pajisje, shënohet "OFFLINE", radha e enkriptuar, dërgim brenda 48 orëve.
- Kodi i fiskalizimit vetëm te `src/lib/fiscal/`.

## Printeri Bluetooth
- `src/lib/printer/`: `navigator.bluetooth.requestDevice` me shërbimet e zakonshme
  (p.sh. `000018f0-0000-1000-8000-00805f9b34fb`) dhe `optionalServices`; karakteristika me write; copa
  20–512 bytes (opsion në cilësime).
- ESC/POS: init, align, bold, total me madhësi të dyfishtë, vija, QR (`GS ( k`), prerja, sirtari.
  58mm = 32 karaktere/rresht, 80mm = 48. Shkronjat ë/ç: CP1250/CP852 ose zëvendësim – opsion.
- Mbaj mend pajisjen e fundit; rilidhje me `navigator.bluetooth.getDevices()`.

## Struktura
```
src/
  app/ (router, layout: Sidebar, TabBar, AuthGuard, nav)
  features/{landing,auth,platform,dashboard,pos,products,stock,reports,settings,salon,boutique,pharmacy,restaurant}/
  components/ui/ (Button, Input, Select, Card, Badge, Table, Tabs, Toggle, Dialog)
  lib/{supabase.ts, money.ts, vat.ts, business.ts, offlineCache.ts, printer/, fiscal/, device/}
electron/           – procesi kryesor i Windows (main.cts, preload.cts → dist-electron/*.cjs), pa logjikë biznesi
electron-builder.yml, capacitor.config.ts, .github/workflows/release.yml – ndërtimi dhe publikimi (docs/publikimi.md)
android/ ios/       – projektet e Capacitor (gjenerohen me `npx cap add`)
  types/database.ts
supabase/
  schema.sql        – skema e plotë për një projekt të ri (ekzekutohet një herë)
  migrations/       – ndryshimet pas fillimit, një skedar për çdo ndryshim
  functions/        – Edge Functions (platform-admin, business-users, pin-login, më vonë fiscal-relay)
```

## Mënyra e punës
- Puno në faza (shih `PROMPT.md`). Pas çdo faze: `npm run build` pa gabime, pastaj trego çfarë u bë.
- **Git:** `main` = versioni live në Vercel. Puna e papërfunduar shkon në degë të veçantë; në `main` vetëm kur
  përdoruesi e miraton.
- **Supabase:** SQL-në dhe Edge Functions i vendos vetë përdoruesi. Sa herë duhet shtuar diçka në Supabase,
  shkruaje qartë nën titullin **"Duhet ta bësh ti në Supabase"**, me skedarin dhe hapat. Para se t'i japësh,
  provoje migrimin në databazë brenda një transaksioni që anulohet.
- Ndryshimet e skemës duhet të mos e prishin versionin live: klienti punon edhe para, edhe pas migrimit
  (rezervë kur mungon kolona/funksioni: kodet 42703, PGRST202, 42P01/PGRST205).
- Çelësat në `.env.local` (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`), asnjëherë në kod.
- Teksti i ndërfaqes në shqip (më vonë edhe serbisht); kodi, emrat e variablave dhe komentet në anglisht.
