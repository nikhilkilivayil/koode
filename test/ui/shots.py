# Opens the pages in headless Chromium with the mock bridge, drives the main
# flows, checks them, and saves screenshots for a visual review.
import json, pathlib, sys
from playwright.sync_api import sync_playwright

root = pathlib.Path(__file__).resolve().parents[2]
out = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else '/tmp/shots')
out.mkdir(parents=True, exist_ok=True)
mock = (root / 'test/ui/mock-api.js').read_text()
overlay = (root / 'src/renderer/overlay.html').as_uri()
settings = (root / 'src/renderer/settings.html').as_uri()
signin = (root / 'src/renderer/signin.html').as_uri()
problems = []

def watch(page):
    page.on('console', lambda m: problems.append(f'console {m.type}: {m.text}') if m.type in ('error', 'warning') and 'ScriptProcessorNode is deprecated' not in m.text else None)
    page.on('pageerror', lambda e: problems.append(f'pageerror: {e}'))

def shot(page, name):
    page.wait_for_timeout(120)
    page.screenshot(path=str(out / f'{name}.png'))

with sync_playwright() as p:
    browser = p.chromium.launch(args=['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'])
    ctx = browser.new_context(viewport={'width': 800, 'height': 700}, device_scale_factor=2, color_scheme='dark')
    ctx.grant_permissions(['microphone'])
    page = ctx.new_page()
    watch(page)
    page.add_init_script(mock)
    # A stand-in for what sits behind the bar in real use: a video call with
    # bright tiles, faces and text. The bar and panels must stay readable on it.
    backdrop = """<svg xmlns='http://www.w3.org/2000/svg' width='800' height='700'>
      <rect width='800' height='700' fill='#202124'/>
      <rect x='8' y='8' width='388' height='338' rx='10' fill='#c8d6e5'/><circle cx='202' cy='150' r='70' fill='#e8b48c'/><rect x='112' y='230' width='180' height='116' rx='40' fill='#3d6fb4'/>
      <rect x='404' y='8' width='388' height='338' rx='10' fill='#f5e6c8'/><circle cx='598' cy='150' r='70' fill='#b97a56'/><rect x='508' y='230' width='180' height='116' rx='40' fill='#c0392b'/>
      <rect x='8' y='354' width='388' height='338' rx='10' fill='#ffffff'/><text x='40' y='420' font-family='Arial' font-size='26' fill='#111'>Quarterly plan: three</text><text x='40' y='460' font-family='Arial' font-size='26' fill='#111'>hires, two launches</text><rect x='40' y='500' width='300' height='20' fill='#2ecc71'/><rect x='40' y='540' width='220' height='20' fill='#e67e22'/>
      <rect x='404' y='354' width='388' height='338' rx='10' fill='#2c3e50'/><circle cx='598' cy='500' r='70' fill='#f1c9a5'/><rect x='508' y='580' width='180' height='112' rx='40' fill='#8e44ad'/>
    </svg>"""
    import urllib.parse
    backdrop_css = "url(\"data:image/svg+xml," + urllib.parse.quote(' '.join(backdrop.split())) + "\") top left / 800px 700px no-repeat #202124"
    page.add_init_script("document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.background = " + json.dumps(backdrop_css) + "; });")
    page.goto(overlay)
    page.wait_for_selector('.bar')
    assert 'keyboard shortcut is in use by another app' in page.locator('.notice .msg').inner_text()
    assert page.locator('.notice .act').inner_text() == 'See shortcuts'
    shot(page, '00-shortcut-warning')
    page.click('.notice .tool')
    assert page.locator('.notice').count() == 0
    shot(page, '01-bar')
    # Moving: a press on the mark that travels is a drag. It starts once the
    # pointer has moved a little, reports its moves, and ends when let go.
    def sent(name):
        return [c[1:] for c in page.evaluate('window.__calls') if c[0] == 'send:' + name]
    grip = page.locator('.grip').bounding_box()
    gx, gy = grip['x'] + grip['width'] / 2, grip['y'] + grip['height'] / 2
    page.mouse.move(gx, gy)
    page.mouse.down()
    page.mouse.move(gx + 2, gy + 1)
    assert sent('overlay:drag') == [['arm']], 'a couple of points is not a drag yet'
    page.mouse.move(gx + 60, gy + 90)
    assert page.locator('#root.dragging').count() == 1
    page.mouse.up()
    drags = [d[0] for d in sent('overlay:drag')]
    assert drags[:2] == ['arm', 'start'] and 'move' in drags and drags[-1] == 'end', drags
    assert page.locator('#root.dragging').count() == 0
    assert sent('overlay:mini') == [], 'a drag is not a click'

    # Tucking away: a click on the mark asks for the small icon.
    page.evaluate('window.__calls.length = 0')
    page.mouse.move(gx, gy)
    page.mouse.down()
    page.mouse.up()
    assert sent('overlay:mini') == [[True]] and sent('overlay:drag') == [['arm']], page.evaluate('window.__calls')
    page.evaluate("() => { __state.app.overlay = { up: false, max: 680, mini: true }; __emit('state', __state); }")
    page.wait_for_timeout(100)
    small = page.evaluate("() => { const r = (q) => document.querySelector(q).getBoundingClientRect(); return { root: [r('#root').width, r('#root').height], orb: [r('.orb').width, r('.orb').height], bar: getComputedStyle(document.querySelector('.bar')).display }; }")
    assert small['root'] == [76, 76] and small['orb'] == [48, 48] and small['bar'] == 'none', small
    shot(page, '01c-tucked-away')
    # the small icon: a drag moves it, a click brings the bar back
    page.evaluate('window.__calls.length = 0')
    page.mouse.move(38, 38)
    page.mouse.down()
    page.mouse.move(120, 90)
    page.mouse.up()
    drags = [d[0] for d in sent('overlay:drag')]
    assert drags[:2] == ['arm', 'start'] and drags[-1] == 'end' and sent('overlay:mini') == [], page.evaluate('window.__calls')
    page.evaluate('window.__calls.length = 0')
    page.mouse.move(38, 38)
    page.mouse.down()
    page.mouse.up()
    assert sent('overlay:mini') == [[False]], page.evaluate('window.__calls')
    page.evaluate("() => { delete __state.app.overlay; __emit('state', __state); }")
    page.wait_for_timeout(100)
    assert page.locator('.bar').is_visible() and page.locator('.orb').is_hidden()

    page.evaluate('window.__calls.length = 0')
    page.click('.tool >> nth=1')  # a button on the bar is not a drag handle
    assert sent('overlay:drag') == [] and sent('overlay:mini') == []
    page.keyboard.press('Escape')
    assert page.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--see').trim()") == '0.62'
    page.evaluate("() => { __state.settings.panelOpacity = 0.4; __emit('state', __state); }")
    assert page.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--see').trim()") == '0.4'
    shot(page, '01b-bar-more-see-through')
    page.evaluate("() => { __state.settings.panelOpacity = 0.62; __emit('state', __state); }")
    assert page.locator('textarea').get_attribute('placeholder') == 'Ask about your screen'
    assert page.locator('.chip .name').inner_text() == 'Board recruitment'
    assert 'null' not in page.locator('.chip').inner_text()

    # ask a question -> streaming answer
    page.fill('textarea', 'What should I say about the fee?')
    page.keyboard.press('Enter')
    calls = page.evaluate('window.__calls')
    assert ['ask', {'text': 'What should I say about the fee?', 'useScreen': True}] in calls, calls
    page.evaluate("""() => {
      __emit('engine', { type: 'turn:start', turn: { id: 't1', kind: 'ask', question: 'What should I say about the fee?', text: '', error: '', hasScreenshot: false, done: false }, status: 'Looking at the screen…' });
      __emit('engine', { type: 'turn:status', id: 't1', hasScreenshot: true, status: 'Thinking…' });
    }""")
    shot(page, '02-thinking')
    assert page.locator('.send.busy').count() == 1
    answer = "> Our fee is **12 percent** of the deal value, paid only when a deal closes.\\n\\nThen add:\\n- No retainer before the first acquisition\\n- The board reviews fees every year\\n\\nThe script does not give a number for travel costs."
    page.evaluate("(a) => { __emit('engine', { type: 'turn:delta', id: 't1', text: a.slice(0, 40) }); __emit('engine', { type: 'turn:done', id: 't1', text: a }); }", answer.replace('\\n', '\n'))
    page.click('.shot')
    page.wait_for_selector('.shot-preview')
    shot(page, '03-answer')
    assert page.locator('.md blockquote').count() == 1
    assert page.locator('.md li').count() == 2
    assert page.locator('.send.busy').count() == 0

    # error turn
    page.evaluate("""() => {
      __emit('engine', { type: 'turn:start', turn: { id: 't2', kind: 'ask', question: 'And travel?', text: '', error: '', hasScreenshot: false, done: false }, status: 'Thinking…' });
      __emit('engine', { type: 'turn:error', id: 't2', message: 'The Anthropic API key was rejected. Check it in Settings › AI & keys.' });
    }""")
    shot(page, '04-error')
    assert page.locator('.err').count() == 1

    # A table in an answer is drawn as a table, with or without a row of heads.
    table = "Facts:\n\n| Item | Value | Source |\n| --- | --- | --- |\n| Fee | **12 percent** | Script |\n| Travel | Not stated<br>Ask finance | Script |\n| Accreditation | Recognised by the national council and partnered with two industry bodies, as the deck says on its second slide | Company_5Year_Projection.xlsx (planning assumptions) |\n\nQuestions:\n\n| Why a board? | \"We want your guidance.\" |\n| How long? | \"Eight hours a month.\" |"
    page.evaluate("__emit('engine', { type: 'turn:start', turn: { id: 't-table', kind: 'ask', question: 'The facts?', text: '', error: '', hasScreenshot: false, done: false }, status: 'Thinking…' })")
    page.evaluate("(t) => __emit('engine', { type: 'turn:done', id: 't-table', text: t })", table)
    page.wait_for_timeout(100)
    drawn = page.evaluate("""() => {
      const md = [...document.querySelectorAll('.turn')].at(-1).querySelector('.md');
      const s = document.querySelector('.panel .scroll');
      return { tables: md.querySelectorAll('table').length, heads: md.querySelectorAll('th').length, cells: md.querySelectorAll('td').length,
               strong: md.querySelectorAll('td strong').length, br: md.querySelectorAll('td br').length, bars: md.innerText.includes('|'), wide: s.scrollWidth - s.clientWidth,
               label: (() => { const r = document.createRange(); r.selectNodeContents([...md.querySelectorAll('td')].find((td) => td.textContent === 'Accreditation')); return r.getClientRects().length; })() };
    }""")
    assert drawn['label'] == 1, ('a one-word label stays on one line; it is not broken to make room', drawn)
    del drawn['label']
    assert drawn == {'tables': 2, 'heads': 3, 'cells': 13, 'strong': 1, 'br': 1, 'bars': False, 'wide': 0}, drawn
    shot(page, '04a-table')

    # A long answer (a whole script): it rests at its first line, the panel
    # scrolls to its last one, and the scrollbar is there to be seen and used.
    script = "# Opening script\n\n" + "\n\n".join(f"**Step {i}.** Say line {i} to the customer, slowly and clearly, then wait for the answer before the next point." for i in range(1, 61))
    page.evaluate("__emit('engine', { type: 'turn:start', turn: { id: 't-long', kind: 'ask', question: 'Show me the full script', text: '', error: '', hasScreenshot: false, done: false }, status: 'Thinking…' })")
    for upto in range(300, len(script) + 600, 600):
        page.evaluate("(t) => __emit('engine', { type: 'turn:delta', id: 't-long', text: t })", script[:upto])
    page.evaluate("(t) => __emit('engine', { type: 'turn:done', id: 't-long', text: t, cut: false })", script)
    page.wait_for_timeout(150)
    long = page.evaluate("""() => {
      const s = document.querySelector('.panel .scroll');
      const q = [...s.querySelectorAll('.turn')].at(-1).querySelector('.q .bubble').getBoundingClientRect();
      const r = s.getBoundingClientRect();
      return { more: s.scrollHeight - s.clientHeight, bar: s.offsetWidth - s.clientWidth, question: q.top - r.top, box: [r.left, r.top, r.width, r.height] };
    }""")
    assert long['more'] > 1000, long
    assert long['bar'] >= 8, ('the scrollbar is always there to see', long)
    assert 0 <= long['question'] < 40, ('a long answer is shown from its question, not from its end', long)
    assert page.locator('.turn .again').count() == 0
    shot(page, '04b-long-answer-start')
    bx, by, bw, bh = long['box']
    page.mouse.move(bx + bw / 2, by + bh / 2)
    for _ in range(40):
        page.mouse.wheel(0, 400)
    page.wait_for_timeout(200)
    end = page.evaluate("() => { const s = document.querySelector('.panel .scroll'); return [s.scrollTop, s.scrollHeight - s.clientHeight, s.innerText.includes('Say line 60 to the customer')]; }")
    assert abs(end[0] - end[1]) < 2 and end[2], ('the wheel reaches the last line', end)
    shot(page, '04c-long-answer-end')
    # a press on the scrollbar scrolls the answer; it does not pick the window up
    page.evaluate('window.__calls.length = 0')
    page.mouse.move(bx + bw - 5, by + 30)
    page.mouse.down()
    page.mouse.move(bx + bw - 5, by + 90)
    page.mouse.up()
    assert sent('overlay:drag') == [], sent('overlay:drag')
    # an answer that the length limit cut says so, and the newest one offers the rest
    page.evaluate("(t) => __emit('engine', { type: 'turn:done', id: 't-long', text: t, cut: true })", script)
    page.wait_for_timeout(100)
    assert 'reached the length limit' in page.locator('.turn .again').inner_text()
    page.evaluate('window.__calls.length = 0')
    page.click('.turn .again .linkbtn')
    assert ['ask', {'text': 'Continue exactly where you stopped.', 'useScreen': False}] in page.evaluate('window.__calls'), page.evaluate('window.__calls')
    page.click('textarea')

    # Esc closes the panel, then start a session
    page.keyboard.press('Escape')
    assert page.locator('.panel').is_hidden()
    page.evaluate("__emit('engine', { type: 'chat:reset' })")
    page.click('.listen')
    page.wait_for_selector('.rec')
    page.wait_for_timeout(1600)
    audio = page.evaluate('window.__audio')
    assert any(a[0] == 'me' and a[1] == 8000 for a in audio), f'no microphone audio blocks: {audio[:5]}'
    page.evaluate("""() => {
      __emit('engine', { type: 'transcript:line', source: 'me', line: { id: 'a', t: 3, speaker: 'me', text: 'Good afternoon, നിങ്ങൾ note വായിച്ചിരുന്നോ?' } });
      __emit('engine', { type: 'transcript:line', source: 'them', line: { id: 'b', t: 9, speaker: 'them', text: 'Yes, I read it. What is the time commitment for a board member?' } });
      __emit('engine', { type: 'transcript:partial', source: 'them', speaker: 'them', text: 'and also how is the equity' });
    }""")
    shot(page, '05-session-empty')
    assert 'and also how is the equity' in page.locator('.caption .said').inner_text()
    page.evaluate("""() => {
      __emit('engine', { type: 'turn:start', turn: { id: 't3', kind: 'assist', question: '', text: '', error: '', hasScreenshot: false, done: false }, status: 'Reading the call…' });
      __emit('engine', { type: 'turn:done', id: 't3', text: '> At the start it is 8 to 12 hours a month, rising to 12 to 15 during a deal.\\n\\nNext in the script: ask about their current role and any conflict.' });
    }""")
    shot(page, '06-session-assist')
    assert page.locator('.bubble.assist').count() == 1
    page.click('.caption .linkbtn')
    shot(page, '07-transcript')
    assert page.locator('.tl').count() == 3 and page.locator('.tl.partial').count() == 1
    page.click('.rec button >> nth=0')
    assert ['session:pause'] in page.evaluate('window.__calls')
    page.evaluate("__emit('engine', { type: 'session:state', session: { state: 'paused', id: 's9', elapsedMs: 75000, lines: [], partial: {}, mixed: false } })")
    shot(page, '08-paused')
    assert page.locator('.rec.paused').count() == 1

    # stop -> history opens
    page.evaluate("""() => {
      __emit('engine', { type: 'chat:reset' });
      __emit('engine', { type: 'session:state', session: { state: 'idle' } });
      __emit('engine', { type: 'session:ended', id: 's1', title: 'Summarising…', summarising: true });
    }""")
    page.wait_for_selector('.row')
    shot(page, '09-history')
    assert page.locator('.row').count() == 4 and page.locator('.more').count() == 1
    assert page.locator('.listen').count() == 1
    page.fill('textarea', 'board')
    page.wait_for_timeout(300)
    shot(page, '10-history-search')
    assert page.locator('.row').count() == 3  # Ask row + two matches
    page.keyboard.press('ArrowDown')
    page.keyboard.press('Enter')
    page.wait_for_selector('.d-title')
    assert page.locator('textarea').input_value() == '', 'search text is cleared when a session opens'
    shot(page, '11-detail-summary')
    assert page.locator('.tab').count() == 3
    # notes that stopped early say so, and can be written again from the transcript
    assert page.locator('.again .why').inner_text().startswith('These notes stop early')
    page.click('.again .linkbtn')
    assert page.locator('.again .linkbtn').is_disabled()
    page.locator('.scroll .md', has_text='Written again').wait_for()
    assert page.locator('.again .why').count() == 0
    shot(page, '11b-detail-summary-rewritten')
    page.click('.tab >> nth=1')
    shot(page, '12-detail-transcript')
    page.click('.tab >> nth=2')
    shot(page, '13-detail-questions')
    # A panel is moved by its title and its empty parts; its text is still
    # selected by pressing on the letters, and its buttons are only buttons.
    page.click('.tab >> nth=0')
    def press_and_pull(x, y):
        page.evaluate('window.__calls.length = 0')
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x + 40, y + 30)
        page.mouse.up()
        return [c[1] for c in page.evaluate('window.__calls') if c[0] == 'send:overlay:drag']
    box = lambda q: page.locator(q).first.bounding_box()
    title = box('.d-title')
    assert press_and_pull(title['x'] + 30, title['y'] + title['height'] / 2)[:2] == ['arm', 'start'], 'the title moves the window'
    foot = box('.panel .foot')
    assert press_and_pull(foot['x'] + foot['width'] / 2, foot['y'] + foot['height'] / 2)[:2] == ['arm', 'start'], 'the empty middle of the footer moves it'
    para = box('.scroll .md li')
    assert press_and_pull(para['x'] + 12, para['y'] + para['height'] / 2) == [], 'a press on the letters selects text'
    assert press_and_pull(para['x'] + para['width'] - 6, para['y'] + para['height'] / 2)[:2] == ['arm', 'start'], 'the empty end of a line moves it'
    copy = box('.panel .foot .linkbtn')
    assert press_and_pull(copy['x'] + 8, copy['y'] + 8) == [], 'a button does not move it'
    page.evaluate('window.getSelection().removeAllRanges()')

    # Little room where the bar is: the whole page may only be 300px tall. The
    # panel gives way and scrolls inside; nothing is cut off.
    page.click('.tab >> nth=0')
    page.evaluate("() => { __state.app.overlay = { up: false, max: 300 }; __emit('state', __state); }")
    page.wait_for_timeout(100)
    measure = """() => {
      const r = (sel) => document.querySelector(sel).getBoundingClientRect();
      const s = document.querySelector('.panel .scroll');
      return { root: r('#root').height, bar: [r('.bar').top, r('.bar').bottom], panel: [r('.panel').top, r('.panel').bottom],
               foot: [r('.panel .foot').top, r('.panel .foot').bottom], scrolls: s ? s.scrollHeight > s.clientHeight + 4 : null,
               view: window.innerHeight };
    }"""
    fit = page.evaluate(measure)
    shot(page, '13b-detail-little-room')
    assert fit['root'] <= 300, fit
    assert fit['foot'][1] <= fit['panel'][1] <= 300 - 14, fit
    assert fit['scrolls'], fit
    last = [c for c in page.evaluate('window.__calls') if c[0] == 'send:overlay:height'][-1]
    assert last[1] <= 300, last

    # Bar low on the screen: panels open over it. The page hangs from the bottom
    # edge of the window, bar last, panel above it, footer inside the panel.
    page.evaluate("() => { __state.app.overlay = { up: true, max: 680 }; __emit('state', __state); }")
    page.wait_for_timeout(100)
    up = page.evaluate(measure)
    shot(page, '13c-detail-over-the-bar')
    assert abs(up['bar'][1] - (up['view'] - 14)) < 1, up
    assert up['panel'][1] < up['bar'][0] and up['panel'][0] >= up['view'] - 680 + 14 - 1, up
    assert up['panel'][0] < up['foot'][0] and up['foot'][1] <= up['panel'][1], up
    page.keyboard.press('Escape')
    page.wait_for_selector('.row')
    up = page.evaluate("() => { const r = (sel) => document.querySelector(sel).getBoundingClientRect(); return { bar: r('.bar').top, panel: r('.panel').bottom, view: window.innerHeight }; }")
    assert up['panel'] < up['bar'], up
    shot(page, '13d-history-over-the-bar')
    page.evaluate("() => { delete __state.app.overlay; __emit('state', __state); }")
    page.wait_for_timeout(100)
    assert page.evaluate("document.querySelector('#root').getBoundingClientRect().top") == 0
    assert page.locator('textarea').input_value() == 'board', 'the search comes back with the list'
    page.keyboard.press('Escape')
    assert page.locator('.panel').is_hidden()
    assert page.locator('textarea').input_value() == ''

    # modes + script picker
    page.click('.chip')
    shot(page, '14-modes')
    assert page.locator('.col').nth(1).locator('.opt').count() == 11
    page.fill('.filter input', 'asha')
    assert page.locator('.col').nth(1).locator('.opt').count() == 1
    page.locator('.col').nth(1).locator('.opt').first.click()
    page.wait_for_timeout(100)
    assert page.locator('.chip .pin').count() == 1
    assert page.locator('.chip .name').inner_text() == 'Asha Menon', page.locator('.chip .name').inner_text()
    shot(page, '15-script-picked')
    page.keyboard.press('Escape')

    # toggles and notice
    page.click('.tool >> nth=0')
    page.wait_for_selector('.notice')
    shot(page, '16-hidden-notice')
    assert page.evaluate('window.__state.settings.hideFromCapture') is True
    page.click('.ask .mini >> nth=0')
    assert page.locator('textarea').get_attribute('placeholder') == 'Ask anything'
    page.evaluate("__emit('engine', { type: 'notice', level: 'error', message: 'Add your ElevenLabs API key in Settings › AI & keys to get a live transcript.', action: 'settings:keys' })")
    shot(page, '17-notice-error')
    assert page.locator('.notice .act').inner_text() == 'Open settings'

    # settings window
    sp = ctx.new_page()
    sp.set_viewport_size({'width': 940, 'height': 680})
    watch(sp)
    sp.add_init_script(mock)
    for name in ['general', 'account', 'keys', 'usage', 'modes', 'shortcuts', 'copy', 'about']:
        sp.goto(settings + '#' + name)
        sp.wait_for_selector('h1')
        sp.wait_for_timeout(250)
        sp.screenshot(path=str(out / f'20-settings-{name}.png'), full_page=False)
    # the see-through slider: 50% see-through is saved as a 0.5 veil
    sp.goto(settings + '#general')
    sp.wait_for_selector('.slider input')
    assert sp.locator('.slider .readout').inner_text() == '38%'
    sp.evaluate("() => { const el = document.querySelector('.slider input'); el.value = '50'; el.dispatchEvent(new Event('input', { bubbles: true })); }")
    assert sp.locator('.slider .readout').inner_text() == '50%'
    assert ['settings:set', {'panelOpacity': 0.5}] in sp.evaluate('window.__calls')
    # a real drag: every step saves and sends new state back, and the slider
    # must stay the same element or the drag would stop after the first step
    box = sp.locator('.slider input').bounding_box()
    sp.evaluate("document.querySelector('.slider input').dataset.kept = '1'")
    x0 = box['x'] + 9 + (box['width'] - 18) * 50 / 70
    y0 = box['y'] + box['height'] / 2
    sp.mouse.move(x0, y0)
    sp.mouse.down()
    for step in range(1, 7):
        sp.mouse.move(x0 - step * 12, y0)
    sp.mouse.up()
    assert sp.evaluate("document.querySelector('.slider input').dataset.kept") == '1', 'the slider is not rebuilt while it is dragged'
    dragged = int(sp.evaluate("document.querySelector('.slider input').value"))
    assert dragged < 40, dragged
    assert sp.locator('.slider .readout').inner_text() == f'{dragged}%'
    assert sp.evaluate('window.__state.settings.panelOpacity') == (100 - dragged) / 100
    sp.screenshot(path=str(out / '22-settings-see-through.png'))
    sp.goto(settings + '#shortcuts')
    sp.wait_for_selector('.hotkey')
    sp.locator('.hotkey').nth(3).click()
    assert sp.locator('.hotkey.recording').count() == 1
    sp.keyboard.press('Meta+Shift+KeyK')
    sp.wait_for_timeout(100)
    assert ['shortcuts:set', {'id': 'newChat', 'accel': 'CommandOrControl+Shift+K'}] in sp.evaluate('window.__calls')
    sp.screenshot(path=str(out / '21-settings-shortcut-changed.png'))
    sp.goto(settings + '#modes')
    sp.wait_for_selector('#mode-context')
    sp.fill('#mode-context', 'New instructions for this mode.')
    sp.wait_for_timeout(700)
    saved = [c for c in sp.evaluate('window.__calls') if c[0] == 'modes:save']
    assert saved and saved[-1][1]['context'] == 'New instructions for this mode.', saved
    assert sp.evaluate("document.activeElement.id") == 'mode-context', 'typing focus is kept across autosave'

    # Usage: what was used on the two keys, in rupees, by stretch of time.
    def cells(row):
        return sp.locator('.spend tbody tr').nth(row).locator('td').all_inner_texts()
    sp.goto(settings + '#usage')
    sp.wait_for_selector('.spend')
    assert sp.locator('h1').inner_text() == 'Usage' and sp.locator('.nav.on').inner_text() == 'Usage'
    assert 'Counted on this Mac since' in sp.locator('.lead').inner_text() and '2026' in sp.locator('.lead').inner_text()
    heads = [t.upper() for t in sp.locator('.spend th').all_inner_texts()]
    assert heads[1:3] == ['TODAY', 'THIS MONTH'] and heads[3].startswith('SINCE '), heads
    # 93 rupees to the dollar. Today: Claude $0.2162, audio 7,601 s at $0.22 an hour.
    assert cells(0) == ['Claude', '₹20.11', '₹72.50', '₹72.50'], cells(0)
    assert cells(1) == ['ElevenLabs', '₹43.20', '₹122.36', '₹122.36'], cells(1)
    total = cells(2)
    assert total[0] == 'Total' and total[1].split() == ['₹63.31', '$0.68'] and total[3].split() == ['₹194.86', '$2.10'], total
    # What it went on, for everything counted: each kind of request and the audio, with its amount.
    assert sp.locator('.headrow select').input_value() == 'all'
    rows = sp.locator('.page .card .item').all_inner_texts()
    assert any(r.startswith('Answers') and '5 questions: 32K tokens in, 21K out' in r and '₹23.92' in r for r in rows), rows
    assert any(r.startswith('Call notes') and '5 sets of notes: 220K tokens in, 8K out' in r and '₹48.43' in r for r in rows), rows
    assert any(r.startswith('Script fixing') and '14 lines' in r and '₹0.19' in r for r in rows), rows
    assert any(r.startswith('Key checks') and '1 check:' in r and 'under ₹0.01' in r for r in rows), rows
    assert any(r.startswith('Live transcription') and '5 h 59 min of audio: your side 3 h 28 min, the other side 2 h 31 min' in r and '₹122.36' in r for r in rows), rows
    assert 'Claude Sonnet 5.5 ₹72.32' in sp.locator('.page h3 .models').inner_text() and 'Claude Haiku 5.5 ₹0.19' in sp.locator('.page h3 .models').inner_text()
    notes = ' '.join(sp.locator('.footnote').all_inner_texts())
    assert 'list prices of' in notes and '$0.22 for an hour of audio' in notes and 'Counted on this Mac only' in notes and "comes from Koode's log" in notes, notes
    shot(sp, '26-settings-usage')
    # Today only: no answers were asked for today, so that row is gone.
    sp.select_option('.headrow select', 'today')
    rows = sp.locator('.page .card .item').all_inner_texts()
    assert not any(r.startswith('Answers') for r in rows) and any(r.startswith('Call notes') and '2 sets of notes' in r for r in rows), rows
    assert any('2 h 7 min of audio' in r for r in rows), rows
    # The rupee rate is the user's to set; every amount follows it.
    rate = sp.locator('input.rate')
    assert rate.input_value() == '93'
    rate.fill('100')
    sp.evaluate("__emit('state', __state)")
    sp.wait_for_timeout(60)
    assert sp.evaluate("document.activeElement.classList.contains('rate')"), 'the rate is not taken away while it is typed'
    rate.press('Enter')
    sp.wait_for_timeout(120)
    assert ['settings:set', {'usdToInr': 100}] in sp.evaluate('window.__calls')
    assert cells(0)[1:] == ['₹21.62', '₹77.96', '₹77.96'], cells(0)
    assert sp.locator('input.rate').input_value() == '100'
    # Fresh figures arrive while the page is open.
    sp.evaluate("() => { __usage.periods.today.usd += 1; __usage.periods.today.claude.usd += 1; __emit('usage', __usage); }")
    sp.wait_for_timeout(60)
    assert cells(0)[1] == '₹121.62', cells(0)
    # The ElevenLabs plan is asked for only when the button is pressed.
    assert not any(c[0] == 'usage:plan' for c in sp.evaluate('window.__calls'))
    sp.locator('.btnrow .btn', has_text='Check plan').click()
    sp.wait_for_selector('text=Creator plan')
    plan = sp.locator('.item', has_text='ElevenLabs').last.inner_text()
    assert 'Creator plan: 41,200 of 1,00,000 credits used (41%), starts afresh on' in plan, plan
    sp.evaluate("window.__planAnswer = { ok: false, message: 'This key may transcribe, but it is not allowed to read the account. The usage page shows what it would have.' }")
    sp.locator('.btnrow .btn', has_text='Check plan').click()
    sp.wait_for_selector('text=is not allowed to read the account')
    sp.locator('.btn', has_text='Open billing page').click()
    sp.locator('.btn', has_text='Open usage page').click()
    opened = [c[1] for c in sp.evaluate('window.__calls') if c[0] == 'open:external']
    assert opened[-2:] == ['https://platform.claude.com/spending/billing', 'https://elevenlabs.io/app/usage'], opened
    sp.locator('.headrow select').select_option('all')
    shot(sp, '27-settings-usage-plan')
    # Before anything was counted the page says so instead of showing a table of zeros' detail.
    sp.evaluate("""() => {
      const none = { usd: 0, claude: { usd: 0, calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, unpriced: 0, kinds: {}, models: {} }, audio: { usd: 0, seconds: 0, me: 0, them: 0 } };
      __emit('usage', { since: null, imported: null, prices: __usage.prices, periods: { today: none, month: none, all: none } });
    }""")
    sp.wait_for_timeout(60)
    assert 'Nothing counted yet' in sp.locator('.page').inner_text() and cells(2)[1].split() == ['₹0.00', '$0.00']
    assert sp.locator('.spend th').last.inner_text().upper() == 'SO FAR'
    sp.evaluate("() => { __state.settings.usdToInr = 93; __emit('state', __state); }")

    # Another Mac: choosing what goes into the installer, making it, and what is shown after.
    def copy_calls():
        return [c[1] for c in sp.evaluate('window.__calls') if c[0] == 'copy:make']
    sp.goto(settings + '#copy')
    sp.wait_for_selector('.make .btn')
    assert sp.locator('h1').inner_text() == 'Another Mac'
    assert sp.locator('.nav.on').inner_text() == 'Another Mac'
    assert sp.locator('select').input_value() == 'mine', 'keys saved on this Mac are the first choice when there are some'
    assert sp.locator('.caution').count() == 1 and 'Anyone who gets the file can use them' in sp.locator('.caution').inner_text()
    assert 'an Apple chip (M1 or newer) and macOS 13 or newer' in sp.locator('.make .help').inner_text()
    # General has no files, so it is not offered; the three modes of one's own are, none ticked.
    rows = sp.locator('.card .item .name').all_inner_texts()
    assert rows == ['API keys', 'Board recruitment', 'Sales conversation', 'Team meeting'], rows
    assert sp.locator('.card .switch[aria-checked="true"]').count() == 0, 'no mode goes along unless it is ticked'
    assert 'Instructions and 10 reference files' in sp.locator('.card .item').nth(1).inner_text()
    assert 'Instructions and 1 reference file' in sp.locator('.card .item').nth(2).inner_text() and 'files' not in sp.locator('.card .item').nth(2).locator('.desc').inner_text()

    # No keys: the warning goes away and the page says what happens instead.
    sp.select_option('select', 'none')
    assert sp.locator('.caution').count() == 0
    assert 'will ask for keys' in sp.locator('.card .item').first.inner_text()
    # Other keys: two fields; what is typed survives a state update from the app.
    sp.select_option('select', 'other')
    assert sp.locator('.otherkeys input').count() == 2 and sp.locator('.caution').count() == 1
    sp.locator('.otherkeys input').first.click()
    sp.keyboard.type('claude-key-for-the-other-mac')
    sp.evaluate("__emit('state', __state)")
    sp.wait_for_timeout(60)
    assert sp.evaluate("document.activeElement.dataset.copyKey") == 'anthropic', 'the field being typed in is not rebuilt'
    sp.keyboard.type('-x')
    assert sp.locator('.otherkeys input').first.input_value() == 'claude-key-for-the-other-mac-x'
    assert sp.locator('.otherkeys input').first.get_attribute('type') == 'password'
    sp.locator('.card .switch').nth(1).click()   # Sales conversation
    shot(sp, '23-settings-another-mac-other-keys')

    # Making it: the button is held, the steps tick off, the result says what to do next.
    sp.evaluate("window.__copyHold = 900")
    sp.click('.make .btn')
    sp.wait_for_selector('.steps .step.now')
    assert sp.locator('.make .btn').is_disabled() and 'Making the installer' in sp.locator('.make .btn').inner_text()
    assert sp.locator('select').is_disabled()
    sp.wait_for_selector('.steps .step[data-step="pack"].now')
    assert sp.locator('.steps .step.done').count() == 4
    shot(sp, '24-settings-another-mac-making')
    sp.wait_for_selector('.card.done')
    assert copy_calls()[-1] == {'keys': 'other', 'otherKeys': {'anthropic': 'claude-key-for-the-other-mac-x', 'elevenlabs': ''}, 'modeIds': ['sales']}, copy_calls()[-1]
    assert sp.locator('.steps').count() == 0
    assert 'Koode Installer.dmg (142 MB) is ready' in sp.locator('.card.done').inner_text()
    assert 'It holds the keys. Delete the file once Koode is on the other Mac.' in sp.locator('.card.done').inner_text()
    assert sp.locator('.todo li').count() == 3 and 'Open Anyway' in sp.locator('.todo').inner_text()
    assert sp.locator('.otherkeys input').first.input_value() == '', 'pasted keys are not kept on the page after the installer is made'
    sp.click('.card.done .btn')
    assert ['copy:reveal'] in sp.evaluate('window.__calls')
    shot(sp, '25-settings-another-mac-done')

    # With the keys of this Mac and no modes: nothing is asked beyond the choice.
    sp.evaluate("window.__copyHold = 0")
    sp.select_option('select', 'mine')
    sp.locator('.card .switch[aria-checked="true"]').click()
    sp.click('.make .btn')
    sp.wait_for_selector('.card.done')
    assert copy_calls()[-1] == {'keys': 'mine', 'modeIds': []}, copy_calls()[-1]
    # A failure is shown in words; closing the save window is not a failure.
    sp.evaluate("window.__copyAnswer = { ok: false, step: 'sign', message: 'codesign: the copy could not be signed' }")
    sp.click('.make .btn')
    sp.wait_for_selector('.errors')
    assert sp.locator('.errors').inner_text() == 'Signing the copy did not finish. codesign: the copy could not be signed' and sp.locator('.card.done').count() == 0
    sp.evaluate("window.__copyAnswer = { ok: false, canceled: true }")
    sp.click('.make .btn')
    sp.wait_for_timeout(120)
    sp.wait_for_selector('.make .btn:not([disabled])')
    assert sp.locator('.errors').count() == 0 and sp.locator('.card.done').count() == 0
    # Account: Google sign-in and the backup.
    def account_calls():
        return [c[0] for c in sp.evaluate('window.__calls') if c[0].startswith('account:') or c[0].startswith('backup:')]
    sp.goto(settings + '#account')
    sp.wait_for_selector('h1')
    assert sp.locator('h1').inner_text() == 'Account'
    assert [n.strip() for n in sp.locator('.side .nav').all_inner_texts()] == ['General', 'Account', 'AI & keys', 'Usage', 'Modes', 'Shortcuts', 'Another Mac', 'About']
    assert 'Koode opens for anyone who uses this Mac' in sp.locator('.lead').inner_text() and sp.locator('.pill').inner_text() == 'Off'
    assert sp.locator('.steps-list li').count() == 6 and 'Desktop app' in sp.locator('.steps-list').inner_text() and 'drive.file' in sp.locator('.steps-list').inner_text()
    assert 'as a test user' in sp.locator('.steps-list').inner_text() and 'privacy policy' in sp.locator('.steps-list').inner_text()
    # The wrong file: what is wrong with it is said, and nothing is set up.
    sp.evaluate("window.__setupAnswer = { ok: false, message: 'This file is for a client of the type “Web application”. Koode needs one of the type “Desktop app”.' }")
    sp.click('[data-account=setup]')
    sp.wait_for_selector('#account-said')
    assert 'Desktop app' in sp.locator('#account-said').inner_text() and sp.locator('.pill').inner_text() == 'Off'
    shot(sp, '30-account-wrong-file')
    # Closing the file window without choosing is not a failure.
    sp.evaluate("window.__setupAnswer = { ok: false, canceled: true }")
    sp.click('[data-account=setup]')
    sp.wait_for_timeout(80)
    assert sp.locator('#account-said').count() == 0
    # The right file: sign-in is set up, and the page offers to sign in.
    sp.evaluate("window.__setupAnswer = null")
    sp.click('[data-account=setup]')
    sp.wait_for_selector('[data-account=signin]')
    assert 'From its next start, Koode asks for it' in sp.locator('.lead').inner_text()
    assert 'Koode asks for sign-in on this Mac' in sp.locator('.page').inner_text()
    shot(sp, '31-account-set-up')
    # Signing in: the button waits for the browser, and can be cancelled.
    sp.evaluate("window.__holdSignIn = true")
    sp.click('[data-account=signin]')
    sp.wait_for_timeout(60)
    assert sp.locator('[data-account=signin]').inner_text() == 'Waiting for Google in your browser…' and sp.locator('[data-account=signin]').is_disabled()
    sp.locator('.btn', has_text='Cancel').click()
    sp.wait_for_timeout(80)
    assert sp.locator('[data-account=signin]').inner_text() == 'Sign in with Google' and sp.locator('#account-said').count() == 0
    # A sign-in that Google refuses is told in its words.
    sp.evaluate("() => { window.__holdSignIn = false; window.__signinAnswer = { ok: false, message: 'Google does not accept the sign-in setup of this copy of Koode (the OAuth client). It has to be a “Desktop app” client that still exists.' }; }")
    sp.click('[data-account=signin]')
    sp.wait_for_selector('#account-said')
    assert 'does not accept the sign-in setup' in sp.locator('#account-said').inner_text()
    # And one that goes through: who it is, and the backup.
    sp.evaluate("window.__signinAnswer = null")
    sp.click('[data-account=signin]')
    sp.wait_for_selector('#account-pill')
    assert sp.locator('#account-pill').inner_text() == 'Signed in' and sp.locator('#account-said').count() == 0
    assert 'Nikhil K' in sp.locator('.page').inner_text() and 'nikhil@example.com' in sp.locator('.page').inner_text()
    assert sp.locator('#backup-line').inner_text() == 'Up to date 4 minutes ago: 14 sessions, 6 modes, your settings and the usage count.', sp.locator('#backup-line').inner_text()
    assert 'Google Drive › Koode App Data' in sp.locator('.page').inner_text() and 'Never the API keys' in sp.locator('.page').inner_text()
    shot(sp, '32-account-signed-in')
    sp.click('[data-account=backup]')
    sp.wait_for_timeout(30)
    assert sp.locator('#backup-line').inner_text() == 'Backing up…' and sp.locator('[data-account=backup]').is_disabled()
    sp.wait_for_function("document.querySelector('#backup-line').textContent.startsWith('Up to date just now')") if False else sp.wait_for_timeout(150)
    assert sp.locator('#backup-line').inner_text().startswith('Up to date just now'), sp.locator('#backup-line').inner_text()
    sp.locator('.btn', has_text='Open in Google Drive').click()
    assert account_calls()[-2:] == ['backup:now', 'backup:open'], account_calls()
    # Trouble with the backup is said where the backup is, with when it last worked.
    sp.evaluate("window.__backupAnswer = { ok: false, code: 'full', message: 'Your Google Drive is full, so nothing more can be backed up until there is room.' }")
    sp.click('[data-account=backup]')
    sp.wait_for_timeout(150)
    assert sp.locator('#backup-line').inner_text().startswith('Your Google Drive is full') and 'The last backup was just now.' in sp.locator('#backup-line').inner_text()
    shot(sp, '33-account-backup-trouble')
    # Google has ended the sign-in: Koode stays open, and asks for it again here.
    sp.evaluate("() => { Object.assign(__state.account, { needsSignIn: true, backup: null }); __emit('state', __state); }")
    sp.wait_for_timeout(80)
    assert sp.locator('#account-pill').inner_text() == 'Needs attention' and 'Google asks for the sign-in again' in sp.locator('.page').inner_text()
    assert sp.locator('#backup-line').inner_text() == 'Off until the sign-in above is put right.' and sp.locator('[data-account=backup]').is_disabled()
    # Signed in without the Drive box ticked.
    sp.evaluate("() => { Object.assign(__state.account, { needsSignIn: false, drive: false }); __emit('state', __state); }")
    sp.wait_for_timeout(80)
    assert 'The backup is off' in sp.locator('.page').inner_text() and 'leave the Google Drive box ticked' in sp.locator('.page').inner_text()
    shot(sp, '34-account-no-drive')
    sp.evaluate("() => { Object.assign(__state.account, { drive: true, backup: { running: false, lastAt: Date.now() - 60000, error: null, sessions: 14, modes: 6, folderId: 'folder-1' } }); __emit('state', __state); }")
    # Signing out and taking the setup off both ask to be pressed twice.
    sp.click('[data-account=signout]')
    assert sp.locator('[data-account=signout]').inner_text() == 'Press again to sign out' and 'account:signout' not in account_calls()
    sp.locator('.side .nav', has_text='General').click()
    sp.locator('.side .nav', has_text='Account').click()
    assert sp.locator('[data-account=signout]').inner_text() == 'Sign out', 'leaving the page forgets the first press'
    sp.click('[data-account=remove]')
    assert sp.locator('[data-account=remove]').inner_text() == 'Press again to take it off' and 'the backup stops' in sp.locator('.page').inner_text()
    sp.click('[data-account=signout]')
    sp.click('[data-account=signout]')
    sp.wait_for_selector('[data-account=signin]')
    assert account_calls()[-1] == 'account:signout'
    sp.click('[data-account=remove]')
    sp.click('[data-account=remove]')
    sp.wait_for_selector('[data-account=setup]')
    assert account_calls()[-1] == 'account:removeSetup' and sp.locator('.pill').inner_text() == 'Off'
    # The installer page says when sign-in goes along.
    sp.locator('.side .nav', has_text='Another Mac').click()
    assert sp.locator('#copy-signin').count() == 0
    sp.evaluate("() => { __state.account.setUp = true; __emit('state', __state); }")
    sp.wait_for_timeout(80)
    assert 'asks whoever opens it to sign in' in sp.locator('#copy-signin').inner_text()
    sp.evaluate("() => { __state.account.setUp = false; __emit('state', __state); }")
    # Usage: the person's other Macs, when the backup has brought their counts.
    sp.goto(settings + '#usage')
    sp.wait_for_selector('.spend')
    assert sp.locator('#other-macs').count() == 0
    sp.evaluate("() => { const u = JSON.parse(JSON.stringify(window.__usage)); u.others = [{ name: 'Office iMac', periods: JSON.parse(JSON.stringify(u.periods)) }]; window.__usage = u; __emit('usage', u); }")
    sp.wait_for_selector('#other-macs')
    rows = sp.locator('#other-macs .item')
    assert rows.count() == 2 and 'Office iMac' in rows.nth(0).inner_text() and '₹194.86' in rows.nth(0).inner_text()
    assert 'All your Macs' in rows.nth(1).inner_text() and '₹389.72' in rows.nth(1).inner_text(), rows.nth(1).inner_text()
    assert 'The table at the top is this Mac.' in sp.locator('.page').inner_text()
    sp.locator('#other-macs').scroll_into_view_if_needed()
    shot(sp, '35-usage-other-macs')
    sp.evaluate("() => { delete window.__usage.others; }")

    # The sign-in window: what Koode opens with when sign-in is set up and nobody is signed in.
    gate = ctx.new_page()
    gate.set_viewport_size({'width': 460, 'height': 640})
    watch(gate)
    gate.add_init_script(mock)
    gate.add_init_script("window.addEventListener('DOMContentLoaded', () => { Object.assign(window.__state.account, { setUp: true }); });")
    gate.goto(signin)
    gate.wait_for_selector('#go')
    assert gate.locator('h1').inner_text() == 'Sign in to Koode' and gate.locator('#go').inner_text() == 'Sign in with Google'
    assert 'null' not in gate.locator('body').inner_text() and 'undefined' not in gate.locator('body').inner_text()
    assert gate.locator('.points li').count() == 3 and 'Koode App Data' in gate.locator('.points').inner_text() and 'never part of the backup' in gate.locator('.points').inner_text()
    assert gate.evaluate('document.documentElement.scrollHeight <= window.innerHeight'), 'everything fits the window without scrolling'
    shot(gate, '36-sign-in')
    gate.evaluate("window.__holdSignIn = true")
    gate.click('#go')
    gate.wait_for_selector('#cancel')
    assert gate.locator('#go').inner_text() == 'Waiting for Google in your browser…' and gate.locator('#go').is_disabled()
    shot(gate, '37-sign-in-waiting')
    gate.click('#cancel')
    gate.wait_for_timeout(80)
    assert gate.locator('#cancel').count() == 0 and gate.locator('.problem').count() == 0 and gate.locator('#go').is_enabled()
    # The longest thing Koode says here still fits the window: what it says when nobody came back from
    # Google, which is also all it can say when Google turned the person away as not being a tester.
    long_trouble = 'Nobody finished signing in. If Google said that Koode is still being tested, the person who set it up has to add that Google address in Google Cloud, under Audience › Test users.'
    assert long_trouble in (root / 'src/main/google.js').read_text(encoding='utf-8'), 'the text checked here is the one Koode says'
    gate.evaluate("(message) => { window.__holdSignIn = false; window.__signinAnswer = { ok: false, message }; }", long_trouble)
    gate.click('#go')
    gate.wait_for_selector('.problem')
    assert gate.locator('.problem').inner_text() == long_trouble
    assert gate.evaluate('document.documentElement.scrollHeight <= window.innerHeight'), 'the window does not need scrolling'
    shot(gate, '38-sign-in-trouble')
    # The privacy policy can be opened from here, before anything is signed.
    gate.click('#privacy')
    assert [c[0] for c in gate.evaluate('window.__calls')][-1] == 'account:privacy'
    # The way out is offered where Koode was set up, and takes two presses.
    gate.click('#without')
    assert 'Press again' in gate.locator('#without').inner_text() and 'account:removeSetup' not in [c[0] for c in gate.evaluate('window.__calls')]
    assert gate.evaluate('document.documentElement.scrollHeight <= window.innerHeight'), 'the fullest state of the window still fits'
    gate.click('#without')
    assert [c[0] for c in gate.evaluate('window.__calls')][-1] == 'account:removeSetup'
    gate.click('#quit')
    assert [c[0] for c in gate.evaluate('window.__calls')][-1] == 'app:quit'
    # An installed copy has no way out but signing in or quitting.
    gate.evaluate("() => { Object.assign(__state.account, { setUp: true, setupMac: false, error: '' }); __emit('account', __state.account); }")
    gate.wait_for_timeout(60)
    assert gate.locator('#without').count() == 0 and gate.locator('#quit').count() == 1
    gate.close()
    sp.goto(settings + '#copy')
    sp.wait_for_selector('.make .btn')

    # Where an installer cannot be made, the page says why and the button is held.
    sp.evaluate("() => { __state.app.copy = { available: false, reason: 'Open Koode with Start.command first. The installer is made from the built app.', chip: '', minMacOS: '13' }; __emit('state', __state); }")
    sp.wait_for_timeout(80)
    assert sp.locator('.make .btn').is_disabled() and 'Start.command' in sp.locator('.make .help').inner_text()
    # In a copy installed on another Mac the page is not there at all.
    sp.evaluate("() => { __state.app.standalone = true; __state.app.madeAt = '2026-12-09T08:00:00.000Z'; __emit('state', __state); }")
    sp.wait_for_timeout(80)
    assert sp.locator('h1').inner_text() == 'General' and 'Another Mac' not in sp.locator('.side').inner_text()
    sp.goto(settings + '#about')
    sp.wait_for_selector('h1')
    sp.evaluate("() => { __state.app.standalone = true; __state.app.madeAt = '2026-12-09T08:00:00.000Z'; __emit('state', __state); }")
    sp.wait_for_timeout(80)
    assert 'installed from a copy made on' in sp.locator('.page').inner_text() and '2026' in sp.locator('.page').inner_text()
    sp.locator('.card .btn', has_text='Show').click()
    assert ['log:show'] in sp.evaluate('window.__calls')
    # About says where the sessions really are, and opens the privacy policy.
    assert 'Kept only on this computer' in sp.locator('.page').inner_text()
    sp.locator('[data-about=privacy]').click()
    assert ['account:privacy'] in sp.evaluate('window.__calls')
    sp.evaluate("() => { Object.assign(__state.account, { setUp: true, account: { sub: '1', email: 'you@example.com', name: 'You' }, drive: true }); __emit('state', __state); }")
    sp.wait_for_timeout(80)
    about = sp.locator('.page').inner_text()
    assert 'backed up to the “Koode App Data” folder in your own Google Drive' in about and 'Kept only on this computer' not in about, about
    shot(sp, '39-about-signed-in')
    browser.close()

print('problems:', json.dumps(problems, indent=1) if problems else 'none')
sys.exit(1 if problems else 0)
