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

## Data എവിടെ

- ചോദ്യങ്ങളും screenshots-ഉം: Anthropic-ലേക്ക്.
- Call audio: ElevenLabs-ലേക്ക് (നിശബ്ദത അയക്കില്ല).
- Sessions, modes, ഫയലുകൾ, keys: ഈ Mac-ൽ മാത്രം, `~/Library/Application Support/Koode/data`. Keys macOS Keychain കൊണ്ട് encrypt ചെയ്താണ് സൂക്ഷിക്കുന്നത്.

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
npm test             # unit tests
python3 test/ui/shots.py /tmp/shots   # pages in headless Chromium + screenshots (Playwright വേണം)
test/smoke/run.sh    # മുഴുവൻ app, stand-in services കൊണ്ട്
npm run package      # dist/Koode-darwin-<arch>/Koode.app (പുറംചട്ട; മാറ്റമില്ലെങ്കിൽ ഒന്നും ചെയ്യില്ല)
node scripts/package.mjs --force   # പുറംചട്ട നിർബന്ധമായി വീണ്ടും build ചെയ്യാൻ
```

ഘടന:

- `src/main/` — main process: `main.js` (windows, tray, shortcuts, IPC), `engine.js` (chat, live session, summary), `llm.js` (Anthropic streaming), `stt.js` (ElevenLabs realtime), `context.js` (prompts, file retrieval), `store.js` (local data), `extract.js` (file text), `capture.js` (screenshot).
- `src/preload/preload.js` — pages-നും main process-നും ഇടയിലെ ഏക പാലം.
- `src/renderer/` — bar (`overlay.*`), settings (`settings.*`), audio capture (`audio.js`).
