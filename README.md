# Koode (കൂടെ)

Call-കൾക്കിടയിൽ കൂടെ നിൽക്കുന്ന ഒരു സ്വകാര്യ സഹായി. സ്ക്രീനിന് മുകളിൽ ഒരു ചെറിയ bar ആയി നിൽക്കും; ചോദിച്ചാൽ സ്ക്രീൻ നോക്കി ഉത്തരം തരും, call കേട്ട് transcript എഴുതും, അടുത്തതായി എന്ത് പറയണം എന്ന് പറഞ്ഞുതരും.

ഇത് നിങ്ങളുടെ Mac-ൽ, നിങ്ങളുടെ സ്വന്തം API keys കൊണ്ട് പ്രവർത്തിക്കുന്നു. Login, subscription, server ഒന്നുമില്ല.

## തുടങ്ങാൻ

1. ഈ ഫോൾഡറിലെ **Start.command** double-click ചെയ്യുക.
   - ആദ്യ തവണ ആവശ്യമായവ install ചെയ്ത് `Koode.app` build ചെയ്യും (കുറച്ച് മിനിറ്റ്, internet വേണം).
   - macOS തുറക്കാൻ സമ്മതിച്ചില്ലെങ്കിൽ: right-click → Open. അല്ലെങ്കിൽ Terminal-ൽ `bash Start.command`.
2. സ്ക്രീനിന് മുകളിൽ Koode bar വരും. വലത്തേ അറ്റത്തെ settings ബട്ടൺ അമർത്തി **AI & keys** തുറക്കുക.
3. രണ്ട് keys paste ചെയ്ത് Save, പിന്നെ Test:
   - **Anthropic (Claude)**: ഉത്തരങ്ങൾക്കും call notes-നും.
   - **ElevenLabs**: live transcription-ന് (Speech to Text അനുവദിച്ച key).
4. ആദ്യമായി ഉപയോഗിക്കുമ്പോൾ macOS മൂന്ന് അനുമതികൾ ചോദിക്കും. മൂന്നും അനുവദിക്കുക:
   - Microphone
   - Screen & System Audio Recording (screenshot-നും മറുവശത്തെ ശബ്ദം കേൾക്കാനും)
   - അനുവദിച്ച ശേഷം Koode ഒരു തവണ quit ചെയ്ത് വീണ്ടും തുറക്കുക.

പിന്നീട് തുറക്കാൻ Start.command വീണ്ടും double-click ചെയ്താൽ മതി (build ആവർത്തിക്കില്ല), അല്ലെങ്കിൽ `dist/Koode-darwin-arm64/Koode.app` നേരിട്ട് തുറക്കാം. ആ app Dock-ലേക്ക് വലിച്ചിടാം.

`Koode.app` ഒരു ചെറിയ പുറംചട്ട മാത്രമാണ്; program ഈ ഫോൾഡറിലെ `src/`-ൽ നിന്നാണ് ഓടുന്നത്. അതുകൊണ്ട് ഈ ഫോൾഡർ delete ചെയ്യരുത്. Program മാറിയാൽ (update) Start.command ഒന്നുകൂടി തുറക്കുക: Koode restart ആകും, macOS അനുമതികൾ വീണ്ടും ചോദിക്കില്ല.

## മറ്റൊരു Mac-ൽ install ചെയ്യാൻ

മറ്റൊരു Mac-ൽ ഈ ഫോൾഡറോ Node.js-ഓ Start.command-ഓ വേണ്ട. ഈ Mac-ലെ Koode തന്നെ ഒരു installer (`.dmg`) ഉണ്ടാക്കിത്തരും; അതിനുള്ളിൽ program മുഴുവനും ഉണ്ട്, keys-ഉം നേരത്തേ set ചെയ്തിരിക്കും.

**ഈ Mac-ൽ**

1. Settings › **Another Mac** തുറക്കുക (അല്ലെങ്കിൽ menu bar-ൽ Koode › Install on Another Mac…).
2. Keys തിരഞ്ഞെടുക്കുക:
   - **The keys saved on this Mac**: ഈ Mac-ലെ അതേ keys. ആ Mac-ലെ ഉപയോഗവും നിങ്ങളുടെ account-ൽ തന്നെ bill ആകും.
   - **Other keys, made for that Mac**: ആ Mac-നു മാത്രമായി ഉണ്ടാക്കിയ keys paste ചെയ്യാം. ഇതാണ് കൂടുതൽ സുരക്ഷിതം: spending limit വെക്കാം, ഈ Mac-നെ തൊടാതെ cancel ചെയ്യാം.
   - **No keys**: ആ Mac-ൽ Settings › AI & keys-ൽ keys കൊടുക്കണം.
3. കൂടെ പോകേണ്ട modes tick ചെയ്യുക (instructions-ഉം reference files-ഉം സഹിതം). Tick ചെയ്യാത്തവ ഈ Mac-ൽ തന്നെ നിൽക്കും.
4. **Make installer…** അമർത്തി സൂക്ഷിക്കേണ്ട സ്ഥലം കൊടുക്കുക. ഒരു മിനിറ്റിനുള്ളിൽ `Koode Installer.dmg` തയ്യാറാകും (ഏകദേശം 140 MB). Call കേൾക്കുന്ന സമയത്ത് ഇത് ചെയ്യില്ല; ആദ്യം Listen നിർത്തുക.

**മറ്റേ Mac-ൽ**

1. ആ file അവിടെ എത്തിക്കുക (AirDrop, USB drive), തുറന്ന് Koode-നെ Applications-ലേക്ക് വലിച്ചിടുക.
2. Applications-ൽ നിന്ന് Koode തുറക്കുക. macOS "could not verify" എന്ന് പറഞ്ഞാൽ: Done അമർത്തി System Settings › Privacy & Security-ൽ താഴേക്ക് scroll ചെയ്ത് **Open Anyway** അമർത്തുക. ഇത് ഒരു തവണ മാത്രം; Koode തുറക്കാൻ ശ്രമിച്ച ശേഷം ഏകദേശം ഒരു മണിക്കൂർ ആ ബട്ടൺ അവിടെ കാണും.
3. Listen അമർത്തുമ്പോൾ macOS Microphone-ഉം Screen & System Audio Recording-ഉം ചോദിക്കും. രണ്ടും അനുവദിച്ച് Koode quit ചെയ്ത് വീണ്ടും തുറക്കുക.

ഇതേ വിവരം installer-നുള്ളിലെ "How to install.txt"-ലും ഉണ്ട്.

**അറിഞ്ഞിരിക്കേണ്ടത്**

- **Installer-ൽ keys ഉണ്ട്.** ആ file കിട്ടുന്ന ആർക്കും ആ keys എടുത്ത് ഉപയോഗിക്കാം; ചെലവ് നിങ്ങളുടെ account-ൽ വരും. വിശ്വാസമുള്ളവർക്ക് മാത്രം കൊടുക്കുക, online-ൽ ഇടരുത്, install കഴിഞ്ഞാൽ file delete ചെയ്യുക. Installer GitHub-ലേക്ക് പോകില്ല (`.dmg` files `.gitignore`-ൽ ഉണ്ട്).
- **ഏത് Mac-ൽ:** installer ഉണ്ടാക്കുന്ന Mac-ന്റെ അതേ തരം chip (Apple chip ആണെങ്കിൽ M1-ഓ പുതിയതോ), macOS 13-ഓ പുതിയതോ.
- **macOS-ന്റെ മുന്നറിയിപ്പ്:** Koode-ന് Apple Developer ID ഇല്ലാത്തതുകൊണ്ടാണ് "Open Anyway" വേണ്ടിവരുന്നത്. AirDrop വഴിയോ download വഴിയോ വന്ന file-ന് ഇത് ഒരു തവണ ചോദിക്കും.
- **കൂടെ പോകുന്നത്:** keys, tick ചെയ്ത modes, General-ലെയും AI & keys-ലെയും settings. **പോകാത്തത്:** History (പഴയ calls), നിങ്ങളുടെ പേര്, microphone തിരഞ്ഞെടുപ്പ്, bar-ന്റെ സ്ഥാനം.
- **Update:** Koode മാറിയാൽ പുതിയ installer ഉണ്ടാക്കി ആ Mac-ൽ പഴയ Koode-ന് മുകളിൽ വീണ്ടും install ചെയ്യുക. പുതിയ keys-ഉം tick ചെയ്ത modes-ഉം അവിടെ പുതുക്കപ്പെടും; ആ Mac-ലെ settings-ഉം History-യും അവിടെ ഉണ്ടാക്കിയ modes-ഉം അതേപടി നിൽക്കും. ഓരോ പുതിയ copy-യെയും macOS പുതിയ app ആയാണ് കാണുന്നത്: Microphone / Screen അനുമതികൾ വീണ്ടും ചോദിച്ചേക്കാം, Keychain ആ Mac-ന്റെ password ചോദിച്ചാൽ **Always Allow** കൊടുക്കുക.
- **Log:** ആ Mac-ൽ `~/Library/Logs/Koode/koode.log` (Settings › About › Diagnostics log › Show). എന്തെങ്കിലും പ്രശ്നം വന്നാൽ ഈ file ആണ് നോക്കേണ്ടത്.
- Installed copy-യിൽ "Another Mac" page ഇല്ല: installer ഉണ്ടാക്കുന്നത് Koode set ചെയ്ത Mac-ൽ മാത്രം.

## Google login-ഉം backup-ഉം

Settings › **Account**. ഇത് set ചെയ്താൽ:

- Koode തുറക്കും മുമ്പ് **Google-ൽ sign in** ചെയ്യാൻ ചോദിക്കും (ഈ Mac-ലും, ഇവിടെ നിന്ന് ഉണ്ടാക്കുന്ന installer-കളിലും).
- Sign in ചെയ്തയാളുടെ sessions (transcript, ചോദ്യോത്തരങ്ങൾ, notes), modes-ഉം അവയുടെ files-ഉം, settings, usage കണക്ക് എന്നിവ **അവരുടെ സ്വന്തം Google Drive-ൽ** "Koode App Data" എന്ന folder-ൽ backup ആകും.
- അതേ Google account-ൽ മറ്റൊരു Mac-ൽ sign in ചെയ്താൽ എല്ലാം അവിടെ തിരികെ വരും.

Set ചെയ്യാത്തിടത്തോളം Koode പഴയതുപോലെ, login ഇല്ലാതെ, ഓടും.

**ഒരു തവണ ചെയ്യേണ്ട setup (Google Cloud, സൗജന്യം)**

Google login ഉള്ള ഏത് app-ഉം Google-ൽ ഒരു തവണ register ചെയ്യണം. Koode set ചെയ്ത Mac-ന്റെ ഉടമയുടെ Google account-ൽ:

1. [console.cloud.google.com](https://console.cloud.google.com)-ൽ ഒരു project ഉണ്ടാക്കുക (പേര്: Koode).
2. APIs & Services › Library-ൽ **Google Drive API** തിരഞ്ഞ് **Enable** ചെയ്യുക.
3. **Google Auth Platform** › Branding: app name (Koode), support email. Audience: **External**. (എല്ലാവരും നിങ്ങളുടെ സ്ഥാപനത്തിന്റെ Google Workspace accounts ആണെങ്കിൽ Internal മതി; അപ്പോൾ പുറത്തുള്ള ആർക്കും sign in ചെയ്യാൻ പറ്റില്ല, step 4 വേണ്ട.)
4. Audience page-ൽ രണ്ടിലൊന്ന്:
   - **Test users › Add users**-ൽ sign in ചെയ്യാൻ പോകുന്ന ഓരോരുത്തരുടെയും Google address ചേർത്ത് **Save** അമർത്തുക; താഴെയുള്ള പട്ടികയിൽ ആ address വന്നോ എന്ന് നോക്കുക. App "Testing"-ൽ നിൽക്കും: ചേർത്തവർക്ക് മാത്രം (100 പേർ വരെ) sign in ചെയ്യാം, ഓരോ 7 ദിവസവും വീണ്ടും sign in ചെയ്യേണ്ടിവരും. പട്ടികയിൽ ഇല്ലാത്തയാൾക്ക് Google "Error 403: access_denied" കാണിക്കും.
   - അല്ലെങ്കിൽ **Publish app** അമർത്തുക; അപ്പോൾ ഏത് Google account-നും sign in ചെയ്യാം, 7 ദിവസത്തെ പരിധിയില്ല. ഇതിന് Google ആദ്യം Branding-ൽ app-ന്റെ home page link-ഉം privacy policy link-ഉം ചോദിക്കും (രണ്ടും എല്ലാവർക്കും തുറക്കാവുന്ന web pages); അവ കൊടുക്കാത്തിടത്തോളം ആ button അമർത്താൻ പറ്റില്ല.
5. Data Access › Add or remove scopes: `.../auth/drive.file`, `openid`, `userinfo.email`, `userinfo.profile` എന്നിവ ചേർക്കുക.
6. Clients › Create client › Application type: **Desktop app** › Create. വരുന്ന window-ൽ നിന്ന് **Download JSON** ചെയ്യുക.
7. Koode-ൽ Settings › Account › **Choose the file…** അമർത്തി ആ file തിരഞ്ഞെടുക്കുക, പിന്നെ **Sign in with Google**.

ആ file-ലുള്ളത് (client ID, client secret) keys-ന്റെ കൂടെ, Keychain കൊണ്ട് encrypt ചെയ്ത്, ഈ Mac-ൽ സൂക്ഷിക്കും; installer-ലും കൂടെ പോകും. GitHub-ലേക്ക് പോകില്ല. Download ചെയ്ത file പിന്നെ delete ചെയ്യാം.

**Koode-ന്റെ home page-ഉം privacy policy-യും**

Publish app-ന് Google ചോദിക്കുന്ന രണ്ട് pages `site/` folder-ൽ ആണ്: `site/index.html` (home page), `site/privacy/index.html` (privacy policy). അവ Netlify-ൽ, `koode-mac` എന്ന project-ൽ, ഉണ്ട്: <https://koode-mac.netlify.app/>, <https://koode-mac.netlify.app/privacy/>. Koode-ൽ sign-in window-ലും Settings › About-ലും നിന്ന് policy തുറക്കാം.

- **Pages മാറ്റാൻ:** files തിരുത്തി, `site` folder-ന്റെ ഉള്ളടക്കം zip ചെയ്ത് (`cd site && zip -r ../koode-site.zip . -x netlify.toml`), Netlify-ൽ `koode-mac` › Deploys page-ലെ "Drag and drop" ഭാഗത്ത് ഇടുക. Build ഒന്നുമില്ല; pages മറ്റൊരു site-ൽ നിന്നും ഒന്നും load ചെയ്യുന്നില്ല (fonts `site/fonts`-ൽ, `_headers` അത് browser-നെക്കൊണ്ട് പാലിപ്പിക്കുന്നു).
- **Policy പറയുന്നത് app ചെയ്യുന്നതുതന്നെ ആയിരിക്കണം.** App പുതിയൊരു service-നോട് സംസാരിച്ചാലോ, Google-നോട് കൂടുതൽ അനുവാദം ചോദിച്ചാലോ, policy പേരെടുത്ത് പറയുന്ന ഒരു setting-ന്റെ പേര് മാറിയാലോ `test/site.test.js` fail ആകും. അപ്പോൾ policy-യും അതിന്റെ മുകളിലെ തീയതിയും പുതുക്കി വീണ്ടും Netlify-ൽ ഇടുക.
- **Address മാറിയാൽ** (സ്വന്തം domain): Google Cloud › Branding-ലെ രണ്ട് links-ഉം authorised domain-ഉം, `src/main/defaults.js`-ലെ `PRIVACY_URL`-ഉം മാറ്റുക.
- Pages-ൽ `noindex` ഉണ്ട്: link അറിയുന്നവർക്ക് തുറക്കാം, search engines-ൽ വരില്ല.
- **Google-ന്റെ sign-in page-ൽ "Koode" എന്ന പേര് കാണാൻ** Branding › **Verify branding** കൂടി വേണം (domain നിങ്ങളുടേതാണെന്ന് Google Search Console-ൽ തെളിയിക്കണം). അതുവരെ Google അവിടെ പേരിന് പകരം `koode-mac.netlify.app` എന്ന domain കാണിക്കും; sign in ചെയ്യാൻ തടസ്സമില്ല.

**അറിഞ്ഞിരിക്കേണ്ടത്**

- **Sign in നടക്കുന്നത് browser-ൽ**, Google-ന്റെ സ്വന്തം page-ൽ. Koode password കാണുന്നില്ല.
- **Drive-ൽ Koode-ന് കിട്ടുന്ന അനുവാദം:** അത് സ്വയം ഉണ്ടാക്കുന്ന folder-ഉം files-ഉം മാത്രം (`drive.file`). Drive-ലെ മറ്റൊന്നും അതിന് കാണാനോ തൊടാനോ പറ്റില്ല. Google-ന്റെ page-ൽ Drive-ന്റെ box untick ചെയ്താൽ sign in ആകും, backup നടക്കില്ല.
- **API keys ഒരിക്കലും backup-ൽ ഇല്ല.** അവ ആ Mac-ൽ മാത്രം. പുതിയ Mac-ൽ keys വരുന്നത് installer വഴിയോ Settings › AI & keys വഴിയോ ആണ്.
- **എപ്പോൾ backup:** Koode തുറന്ന് ഒരു നിമിഷം കഴിഞ്ഞ്, എന്തെങ്കിലും മാറി കുറച്ച് കഴിഞ്ഞ്, ഓരോ 15 മിനിറ്റിലും. Call കേൾക്കുന്ന സമയത്ത് ഒന്നും അയക്കില്ല. Settings › Account-ൽ **Back up now** ഉണ്ട്.
- **Delete:** Koode-ൽ ഒരു session-ഓ mode-ഓ delete ചെയ്താൽ Drive-ൽ അത് bin-ലേക്ക് പോകും (30 ദിവസം അവിടെ നിന്ന് തിരിച്ചെടുക്കാം), അതേ account-ലുള്ള മറ്റ് Macs-ലും മാറും. Drive-ൽ നേരിട്ട് ഒരു file-ഓ folder മുഴുവനോ കളഞ്ഞാൽ Mac-ൽ നിന്ന് ഒന്നും പോകില്ല; അടുത്ത backup-ൽ അത് വീണ്ടും അവിടെ വരും.
- **രണ്ട് Macs-ൽ ഒരേ session മാറ്റിയാൽ** അവസാനം മാറ്റിയത് നിൽക്കും.
- **ഓരോ account-നും സ്വന്തം data:** ഒരു Mac-ൽ ആദ്യം sign in ചെയ്യുന്നയാൾക്ക് അവിടെ അതുവരെ ഉള്ള data കിട്ടും. പിന്നീട് മറ്റൊരാൾ sign in ചെയ്താൽ അവർക്ക് ഒഴിഞ്ഞ, സ്വന്തം ഇടം; ആദ്യത്തെയാളുടെ sessions അവർ കാണില്ല, അവരുടെ Drive-ലേക്ക് പോകുകയുമില്ല. Keys മാത്രം ആ Mac-ൽ എല്ലാവർക്കും ഒന്നാണ്.
- **Usage:** ഓരോ Mac-ഉം അതിന്റെ കണക്ക് വെവ്വേറെ backup ചെയ്യും. Settings › Usage-ൽ "Your other Macs" എന്നതിൽ നിങ്ങളുടെ മറ്റ് Macs-ന്റെ തുകയും ആകെയും കാണാം.
- **Sign out:** Koode വീണ്ടും തുറന്ന് sign-in ചോദിക്കും. Data Drive-ലും ആ Mac-ലും നിൽക്കും.
- **Google sign-in പിന്നീട് തീർന്നാൽ** (password മാറ്റി, access പിൻവലിച്ചു): Koode തുറന്നുതന്നെ ഇരിക്കും; Settings › Account-ൽ വീണ്ടും sign in ചെയ്യുന്നതുവരെ backup നിൽക്കും.
- **Login വേണ്ടെന്ന് വെക്കാൻ:** Koode set ചെയ്ത Mac-ൽ Settings › Account › Take sign-in off. Installed copy-യിൽ ഇത് മാറ്റാൻ പറ്റില്ല; അത് installer-നെ പിന്തുടരും.
- Login ഒരു പൂട്ടല്ല: installer-ൽ keys ഉള്ളിടത്തോളം, ആ file കയ്യിലുള്ളയാൾക്ക് keys എടുക്കാൻ login തടസ്സമല്ല. ആർക്കൊക്കെ sign in ചെയ്യാം എന്ന് നിയന്ത്രിക്കുന്നത് Google Cloud-ലെ Audience ആണ് (Internal, അല്ലെങ്കിൽ Testing-ലെ test users).

## ഉപയോഗം

| ചെയ്യേണ്ടത് | എങ്ങനെ |
| --- | --- |
| Bar കാണിക്കുക / മറയ്ക്കുക | `⌘ \` |
| സ്ക്രീനിനെ കുറിച്ച് ചോദിക്കുക | Bar-ൽ ടൈപ്പ് ചെയ്ത് Enter |
| Call കേൾക്കാൻ തുടങ്ങുക / നിർത്തുക | **Listen** ബട്ടൺ, അല്ലെങ്കിൽ `⇧ ⌘ \` |
| ഇപ്പോൾ എന്ത് പറയണം (Assist) | `⌘ ↵` |
| പുതിയ chat | `⌘ R` (bar-ൽ ടൈപ്പ് ചെയ്യുമ്പോൾ) |
| Bar-ഉം panel-ഉം നീക്കുക | Bar-ന്റെയോ panel-ന്റെയോ title-ലോ ഒഴിഞ്ഞ ഭാഗത്തോ പിടിച്ച് വലിക്കുക; അല്ലെങ്കിൽ `⌘` + arrow keys |
| ചെറിയ icon ആക്കി മാറ്റിവെക്കുക | Bar-ന്റെ ഇടത്തേ അറ്റത്തെ Koode ചിഹ്നത്തിൽ click. തിരികെ കൊണ്ടുവരാൻ ആ icon-ൽ click |
| ഉത്തരം scroll ചെയ്യുക | Trackpad / mouse wheel, വലത്തേ അറ്റത്തെ scrollbar, അല്ലെങ്കിൽ `⇧ ⌘ ↑` / `⇧ ⌘ ↓` |
| പഴയ sessions | bar-ലെ History ബട്ടൺ |

എല്ലാ shortcuts-ഉം Settings › Shortcuts-ൽ മാറ്റാം. ഇതേ keys ഉപയോഗിക്കുന്ന മറ്റൊരു ആപ്പ് (ഉദാ. Cluely) ഒരേ സമയം തുറന്നിരുന്നാൽ ആ shortcuts Koode-ൽ പ്രവർത്തിക്കില്ല; bar അത് അറിയിക്കും. ആ ആപ്പ് quit ചെയ്യുക, അല്ലെങ്കിൽ keys മാറ്റുക.

### നീണ്ട ഉത്തരങ്ങൾ

ഉത്തരങ്ങൾ സാധാരണ ചെറുതായിരിക്കും. ഒരു script-ഓ file-ഓ **മുഴുവനായി** കാണിക്കാൻ പറഞ്ഞാൽ (ഉദാ: "show me the full script") Koode അത് മുഴുവൻ എഴുതും. Panel-നേക്കാൾ നീളമുള്ള ഉത്തരം അതിന്റെ തുടക്കം മുതൽ കാണിക്കും; ബാക്കി താഴേക്ക് scroll ചെയ്ത് വായിക്കാം. വളരെ അപൂർവമായി ഒരു ഉത്തരം നീളപരിധിയിൽ തട്ടി നിന്നാൽ അതിനു താഴെ അത് പറയും, **Continue** അമർത്തിയാൽ ബാക്കി വരും.

### Bar എവിടെ വെക്കണം

Bar സ്ക്രീനിൽ എവിടെയും വെക്കാം; അടുത്ത തവണ തുറക്കുമ്പോഴും അവിടെത്തന്നെ വരും. ഉത്തരങ്ങൾ, transcript, History എന്നിവ സാധാരണ bar-ന് **താഴെ** തുറക്കും. Bar സ്ക്രീനിന്റെ താഴെ ഭാഗത്താണെങ്കിൽ (താഴെ സ്ഥലം കുറവും മുകളിൽ കൂടുതലും) അവ bar-ന് **മുകളിലേക്ക്** തുറക്കും; bar അനങ്ങില്ല. ഏത് സ്ഥലത്തായാലും panel സ്ക്രീനിന് പുറത്തേക്ക് പോകില്ല: സ്ഥലം കുറവാണെങ്കിൽ panel ചെറുതായി അകത്ത് scroll ചെയ്യും.

Bar വേണ്ടാത്ത സമയത്ത് ഇടത്തേ അറ്റത്തെ Koode ചിഹ്നത്തിൽ click ചെയ്താൽ bar-ഉം panel-ഉം മറഞ്ഞ് ഒരു ചെറിയ വട്ടത്തിലുള്ള icon മാത്രം ബാക്കിയാകും. ആദ്യ തവണ അത് സ്ക്രീനിന്റെ വലത്തേ അറ്റത്ത്, bar ഇരുന്ന ഉയരത്തിൽ പോയി നിൽക്കും; വലിച്ച് എവിടെയും വെക്കാം, അടുത്ത തവണ അവിടെത്തന്നെ വരും. Icon-ൽ click ചെയ്താൽ bar പഴയ സ്ഥലത്ത് തിരികെ വരും. Call കേൾക്കുന്നുണ്ടെങ്കിൽ icon-ൽ ഒരു ചുവന്ന കുത്ത് കാണാം; കേൾക്കൽ നിൽക്കില്ല. Assist (`⌘ ↵`) അമർത്തിയാലോ ഒരു മുന്നറിയിപ്പ് വന്നാലോ bar തനിയെ തിരികെ വരും.

Panel-ലെ എഴുത്ത് select ചെയ്യാൻ അക്ഷരങ്ങൾക്ക് മുകളിൽ തന്നെ അമർത്തി വലിക്കുക; അക്ഷരമില്ലാത്ത ഭാഗത്ത് അമർത്തി വലിച്ചാൽ window നീങ്ങും.

### ഓരോ call-നും script

1. Settings › Modes-ൽ ഒരു mode ഉണ്ടാക്കുക (ഉദാ. "Board calls"). Instructions-ൽ നിങ്ങൾ ആര്, call-ന്റെ ലക്ഷ്യം എന്ത് എന്ന് എഴുതുക.
2. "Add reference files" വഴി call scripts ചേർക്കുക (PDF, Word, PowerPoint, text, Markdown).
3. Call-ന് മുമ്പ് bar-ലെ mode chip അമർത്തി വലത്തെ പട്ടികയിൽ നിന്ന് ആ ആളുടെ script തിരഞ്ഞെടുക്കുക. അപ്പോൾ ആ ഒരു ഫയൽ മാത്രം പൂർണ്ണമായി വായിക്കും.
4. ഒന്നും തിരഞ്ഞെടുത്തില്ലെങ്കിൽ എല്ലാ ഫയലുകളിൽ നിന്നും call-ന് ചേരുന്ന ഭാഗങ്ങൾ കണ്ടെത്തി ഉപയോഗിക്കും.

AI ഉത്തരത്തിൽ മഞ്ഞ വരയുള്ള ഭാഗം നിങ്ങൾക്ക് അതേപടി പറയാനുള്ള വാചകമാണ്.

### മലയാളം

Settings › General › Spoken language "Malayalam + English (mixed)" ആണ് default. മലയാളം മലയാള ലിപിയിലും English English-ലും transcript-ൽ വരും. ഉത്തരങ്ങൾ മലയാളത്തിൽ വേണമെങ്കിൽ Answer language മാറ്റുക.

ഇത് രണ്ട് വഴിക്കാണ് ഉറപ്പാക്കുന്നത്:

- Transcriber (ElevenLabs) ഒരു മലയാളം വാചകത്തിനു ശേഷം വരുന്ന English-ഉം മലയാളം ലിപിയിൽ എഴുതാറുണ്ട്. അതുകൊണ്ട് ഓരോ മലയാളം വാചകത്തിനു ശേഷവും Koode transcriber-മായി പുതിയ connection തുടങ്ങുന്നു; അടുത്ത വാചകത്തിന്റെ ഭാഷ പുതുതായി തിരിച്ചറിയും.
- ഒരേ വാചകത്തിനുള്ളിൽ മലയാളത്തിൽ നിന്ന് English-ലേക്ക് മാറിയാൽ ആ വരി ആദ്യം മലയാളം ലിപിയിൽ വരും; ഒന്നുരണ്ട് സെക്കൻഡിനുള്ളിൽ Claude (Haiku) അത് English ലിപിയിലേക്ക് മാറ്റിയെഴുതും. മലയാളം വാചകത്തിനുള്ളിലെ ഒറ്റ English വാക്കുകൾ (സോഫ്റ്റ്‌വെയർ, മീറ്റിംഗ്) അങ്ങനെതന്നെ നിൽക്കും. ഇത് വേണ്ടെങ്കിൽ Settings › General › "Write English in English letters" off ആക്കുക.

മുഴുവൻ English-ൽ ഉള്ള call ആണെങ്കിൽ Spoken language "English" ആക്കുന്നതാണ് ഏറ്റവും കൃത്യം.

### പിന്നിലുള്ളത് കാണുന്ന (see-through) സ്ക്രീൻ

Bar-ഉം അതിന് താഴെ തുറക്കുന്ന എല്ലാ panel-കളും (ഉത്തരങ്ങൾ, live transcript, History, session summary, mode picker, notices) ഒരു ഇരുണ്ട പാളി മാത്രമാണ്; പിന്നിലുള്ള window അതിലൂടെ കാണാം. Google Meet-ൽ ആളുകളെ കണ്ടുകൊണ്ടുതന്നെ മുകളിലെ എഴുത്ത് വായിക്കാം. തിളക്കമുള്ള ഭാഗത്തിന് മുകളിലും വായിക്കാൻ അക്ഷരങ്ങൾക്ക് നേരിയ ഇരുണ്ട നിഴൽ ഉണ്ട്.

എത്രത്തോളം കാണണം എന്നത് Settings › General › "See-through" slider-ൽ മാറ്റാം: 0% = പൂർണ്ണമായും മറയ്ക്കും, 70% = ഏറ്റവും കൂടുതൽ കാണാം. തുടക്കത്തിൽ 38% (Cluely-യുടെ bar-ന്റെ അതേ അളവ്). Slider നീക്കുമ്പോൾത്തന്നെ bar-ൽ മാറ്റം കാണാം. Settings window മാത്രം സാധാരണ (മറയ്ക്കുന്ന) window ആണ്.

### Screen share-ൽ മറയ്ക്കൽ

Bar-ലെ കണ്ണ് ബട്ടൺ അമർത്തിയാൽ Koode screen share-ലും recording-ലും കാണില്ല; Dock, menu bar icons-ഉം മറയും. തിരികെ കൊണ്ടുവരാൻ `⌘ \`. ആദ്യം Google Meet / Zoom-ൽ സ്വന്തമായി ഒരു test share ചെയ്ത് ഉറപ്പിക്കുക.

### എത്ര ചെലവായി (Usage)

Settings › **Usage**-ൽ Koode നിങ്ങളുടെ keys-ൽ എത്ര ഉപയോഗിച്ചു, അതിന് എത്ര രൂപ ആയി എന്ന് കാണാം: Claude, ElevenLabs, ആകെ; ഇന്ന്, ഈ മാസം, കണക്ക് തുടങ്ങിയത് മുതൽ. താഴെ "What it went on"-ൽ അത് എന്തിനൊക്കെ പോയി എന്നും ഉണ്ട്: ഉത്തരങ്ങൾ (Answers), call notes, script fixing (transcript-ലെ വരികൾ ശരിയായ ലിപിയിലാക്കൽ), key checks, live transcription (നിങ്ങളുടെ വശം, മറുവശം).

- **എങ്ങനെ കണക്കാക്കുന്നു:** Claude-ലേക്കുള്ള ഓരോ request-നും Claude തന്നെ മറുപടിയോടൊപ്പം അയക്കുന്ന tokens-ന്റെ എണ്ണം, ElevenLabs-ലേക്ക് അയച്ച audio-യുടെ നീളം. ഇവയെ അതത് service-ന്റെ list price കൊണ്ട് ഗുണിച്ച് dollar-ൽ, പിന്നെ രൂപയിൽ. ഇത് ഒരു കണക്കുകൂട്ടലാണ്, bill അല്ല: tax-ഉം bank-ന്റെ conversion charge-ഉം ഇതിലില്ല, അതുകൊണ്ട് card-ൽ വരുന്ന തുക അല്പം കൂടാം. ElevenLabs plan-ൽ ഉൾപ്പെട്ട മണിക്കൂറുകൾ ഉണ്ടെങ്കിൽ അവിടെ വരുന്ന തുക കുറയാം.
- **രൂപ:** അതേ page-ലെ "Rupees for one US dollar" (തുടക്കത്തിൽ ₹93). നിങ്ങളുടെ card-ന് കിട്ടുന്ന rate അവിടെ കൊടുത്താൽ എല്ലാ തുകയും അതനുസരിച്ച് മാറും.
- **ഈ Mac മാത്രം:** ഈ Mac-ലെ Koode ഉപയോഗിച്ചത് മാത്രമാണ് ഇവിടെ. അതേ keys ഉള്ള മറ്റൊരു Mac-ലെ Koode അതിന്റെ കണക്ക് ആ Mac-ൽ വെക്കും. Account-ൽ ആകെ എത്ര ആയി എന്നത് അതത് service-ന്റെ page-ലാണ്: **Open billing page** (Claude), **Open usage page** (ElevenLabs; അവിടെ ഓരോ API key-ക്കും വേർതിരിച്ച് കാണാം). **Check plan** അമർത്തിയാൽ ElevenLabs plan-ൽ ഈ മാസം എത്ര credits തീർന്നു എന്ന് Koode തന്നെ ചോദിച്ച് കാണിക്കും.
- **പഴയ ഉപയോഗം:** ഈ page വരുന്നതിന് മുമ്പുള്ളത് `logs/koode.log`-ൽ ബാക്കിയുള്ളതിൽ നിന്ന് ഒരു തവണ എടുക്കും (script fixing ഒഴികെ; അതിന്റെ എണ്ണം log-ൽ ഇല്ല).
- വില മാറിയാൽ തിരുത്തേണ്ടത് `src/main/prices.js`. പഴയ ദിവസങ്ങളുടെ കണക്ക് അന്നത്തെ വിലയിൽ തന്നെ നിൽക്കും.

## Data എവിടെ

- ചോദ്യങ്ങളും screenshots-ഉം: Anthropic-ലേക്ക്.
- Call audio: ElevenLabs-ലേക്ക് (നിശബ്ദത അയക്കില്ല).
- Sessions, modes, ഫയലുകൾ, keys: ഈ Mac-ൽ, `~/Library/Application Support/Koode/data`. Keys macOS Keychain കൊണ്ട് encrypt ചെയ്താണ് സൂക്ഷിക്കുന്നത്.
- Google sign-in set ചെയ്തിട്ടുണ്ടെങ്കിൽ: sessions, modes, settings, usage കണക്ക് എന്നിവ sign in ചെയ്തയാളുടെ Google Drive-ലെ "Koode App Data" folder-ലും (മുകളിലെ "Google login-ഉം backup-ഉം" കാണുക). Keys അവിടെ പോകില്ല. Sign-in token-ഉം Google client-ഉം `device.json`-ൽ, Keychain കൊണ്ട് encrypt ചെയ്ത്.
- ഉപയോഗത്തിന്റെ കണക്ക് (Settings › Usage): അതേ folder-ലെ `usage.json`. അതിൽ ദിവസം തിരിച്ചുള്ള tokens-ന്റെ എണ്ണവും audio-യുടെ നീളവും തുകയും മാത്രം; സംസാരിച്ചതോ ചോദിച്ചതോ അതിലില്ല.
- മറ്റൊരു Mac-നുള്ള installer ഉണ്ടാക്കുമ്പോൾ മാത്രം, നിങ്ങൾ തിരഞ്ഞെടുത്ത keys-ഉം modes-ഉം ആ file-ലേക്ക് പോകും (മുകളിലെ "മറ്റൊരു Mac-ൽ install ചെയ്യാൻ" കാണുക).

നിയമമോ നിങ്ങളുടെ ധാരണയോ ആവശ്യപ്പെടുന്നിടത്ത്, call transcribe ചെയ്യുന്നുണ്ടെന്ന് മറുവശത്തുള്ളവരോട് പറയുക.

## അറിഞ്ഞിരിക്കേണ്ടവ

- മറുവശത്തെ ശബ്ദം വേർതിരിച്ച് ("Them") കിട്ടാൻ macOS 14.2 അല്ലെങ്കിൽ പുതിയത് വേണം, build ചെയ്ത `Koode.app` ആയി ഓടണം (`npm start` വഴി അല്ല).
- Headphones ഉപയോഗിച്ചാൽ transcript ഏറ്റവും വൃത്തിയാകും. Speaker ആണെങ്കിൽ mic മറുവശത്തെ ശബ്ദവും കേൾക്കും; ആവർത്തനങ്ങൾ Koode ഒഴിവാക്കാൻ ശ്രമിക്കും.
- Cluely-യും Koode-ഉം ഒരേ സമയം ഓടിയാൽ ഒരേ shortcut രണ്ടിലും പ്രവർത്തിക്കും (ഉദാ: ⌘\ രണ്ടും മറയ്ക്കും). Koode ഉപയോഗിക്കുമ്പോൾ Cluely quit ചെയ്യുക, അല്ലെങ്കിൽ Settings › Shortcuts-ൽ മാറ്റുക.
- macOS അനുമതികൾ `Koode.app` എന്ന പുറംചട്ടയോടാണ് ബന്ധിച്ചിരിക്കുന്നത്. `src/`-ലെ മാറ്റങ്ങൾ അതിനെ ബാധിക്കില്ല. പുറംചട്ട തന്നെ വീണ്ടും build ആയാൽ മാത്രം (Electron പതിപ്പ്, icon, `scripts/package.mjs` എന്നിവ മാറുമ്പോൾ) macOS അനുമതികളും Keychain-ഉം വീണ്ടും ചോദിക്കും.
- Listen ഓണാക്കി മറന്നുപോയാൽ: 10 മിനിറ്റ് ആരും സംസാരിച്ചില്ലെങ്കിൽ Koode തനിയെ നിർത്തി session സേവ് ചെയ്യും.
- Call കഴിയുമ്പോൾ എഴുതുന്ന notes (Summary) ശരിയായില്ലെങ്കിൽ: History › ആ session › Summary › **Write again**. സേവ് ചെയ്ത transcript-ൽ നിന്ന് വീണ്ടും എഴുതും; അത് പരാജയപ്പെട്ടാൽ പഴയ notes അങ്ങനെതന്നെ നിൽക്കും. വളരെ നീണ്ട call-ന്റെ notes പരിധി കടന്ന് പാതിയിൽ നിന്നാൽ അത് notes-ന് താഴെ എഴുതിക്കാണിക്കും.
- പ്രശ്നം അന്വേഷിക്കാൻ `logs/koode.log` ഉണ്ട്. അതിൽ സാങ്കേതിക വിവരങ്ങൾ മാത്രം (connections, അനുമതികൾ, errors, ശബ്ദത്തിന്റെ അളവ്); സംസാരിച്ചതോ ചോദിച്ചതോ ഉത്തരങ്ങളോ keys-ഓ അതിൽ എഴുതില്ല.
- Calendar, meeting reminders, auto update എന്നിവ ഈ പതിപ്പിൽ ഇല്ല.

## Developers-ന്

```bash
npm install
npm start            # dev mode (system audio capture ഇല്ലാതെ)
npm test             # unit tests (site/-ലെ pages app-നോട് ഒത്തുനോക്കുന്ന test/site.test.js ഉൾപ്പെടെ)
python3 test/ui/shots.py /tmp/shots   # pages in headless Chromium + screenshots (Playwright വേണം)
test/smoke/run.sh    # മുഴുവൻ app, stand-in services കൊണ്ട്
test/smoke/standalone.sh   # മറ്റൊരു Mac-ൽ install ചെയ്ത copy ആയി
test/smoke/earlier.sh      # പഴയ പതിപ്പ് ഉപയോഗിച്ച Mac-ലെ ആദ്യ തുടക്കം: log-ൽ നിന്ന് ഉപയോഗത്തിന്റെ കണക്ക് എടുക്കൽ
test/smoke/account.sh      # Google sign-in, backup, രണ്ടാമത്തെ Mac-ൽ restore (stand-in Google: test/fake-google.js)
npm run package      # dist/Koode-darwin-<arch>/Koode.app (പുറംചട്ട; മാറ്റമില്ലെങ്കിൽ ഒന്നും ചെയ്യില്ല)
node scripts/package.mjs --force   # പുറംചട്ട നിർബന്ധമായി വീണ്ടും build ചെയ്യാൻ
```

ഘടന:

- `src/main/` — main process: `main.js` (windows, tray, shortcuts, IPC), `engine.js` (chat, live session, summary), `llm.js` (Anthropic streaming), `stt.js` (ElevenLabs realtime), `context.js` (prompts, file retrieval), `store.js` (local data), `extract.js` (file text), `capture.js` (screenshot), `usage.js` (ഉപയോഗത്തിന്റെ കണക്ക്), `prices.js` (വിലകൾ), `copy.js` / `preset.js` (മറ്റൊരു Mac-നുള്ള installer), `google.js` (Google sign-in), `device.js` (ഈ Mac-ലെ account), `drive.js` (Drive), `backup.js` (backup-ഉം restore-ഉം).
- `src/preload/preload.js` — pages-നും main process-നും ഇടയിലെ ഏക പാലം.
- `site/` — web-ലെ home page-ഉം privacy policy-യും (Netlify-ൽ; app-ന്റെ ഭാഗമല്ല, installer-ൽ പോകില്ല).
- `src/renderer/` — bar (`overlay.*`), settings (`settings.*`), sign-in window (`signin.*`), audio capture (`audio.js`).
