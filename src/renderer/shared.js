'use strict';

// Small helpers shared by the bar and the settings window: DOM builder, icons,
// a safe Markdown renderer and time formatting.

(function initShared() {
  const ICONS = {
    screen: '<rect x="3" y="4.5" width="18" height="12" rx="2.5"/><path d="M8.5 20h7M12 16.5V20"/>',
    eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="2.8"/>',
    eyeOff: '<path d="M4 4l16 16M9.9 5.8A9.6 9.6 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-3 3.8M6.3 7.6A16.6 16.6 0 0 0 2.5 12S6 18.5 12 18.5c1.5 0 2.9-.4 4.1-1"/><path d="M9.9 10a2.8 2.8 0 0 0 4 4"/>',
    mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/>',
    pause: '<path d="M8.5 5.5v13M15.5 5.5v13"/>',
    play: '<path d="M8 5.5v13l10.5-6.5Z"/>',
    stop: '<rect x="6.5" y="6.5" width="11" height="11" rx="2.2"/>',
    history: '<path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1L3.5 8.5M3.5 4v4.5H8"/><path d="M12 8v4.3l2.8 1.7"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2.8v2.4M12 18.8v2.4M21.2 12h-2.4M5.2 12H2.8M18.5 5.5l-1.7 1.7M7.2 16.8l-1.7 1.7M18.5 18.5l-1.7-1.7M7.2 7.2 5.5 5.5"/>',
    chevron: '<path d="m6.5 9.5 5.5 5.5 5.5-5.5"/>',
    back: '<path d="M10.5 5.5 4 12l6.5 6.5M4.5 12H20"/>',
    enter: '<path d="M19 5v6a3 3 0 0 1-3 3H6M9.5 10.5 6 14l3.5 3.5"/>',
    copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2.2"/><path d="M5.5 15.5h-1a1 1 0 0 1-1-1v-9a2 2 0 0 1 2-2h9a1 1 0 0 1 1 1v1"/>',
    trash: '<path d="M4.5 7h15M9.5 7V4.8h5V7M6.5 7l.8 12.2h9.4L17.5 7M10 10.5v5.5M14 10.5v5.5"/>',
    close: '<path d="m6 6 12 12M18 6 6 18"/>',
    file: '<path d="M6.5 3.5h7l4 4v13h-11Z"/><path d="M13.5 3.5v4h4M9 13h6M9 16.5h4"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    export: '<path d="M12 15V4M7.5 8.5 12 4l4.5 4.5M5 14.5v4.5h14v-4.5"/>',
    spark: '<path d="M12 3.5 13.8 9 19 10.5 13.8 12.5 12 18l-1.8-5.5L5 10.5 10.2 9Z"/><path d="M18.5 16v4M16.5 18h4"/>',
    resume: '<path d="M4 12a8 8 0 1 1 2.4 5.7"/><path d="M4 18.5V13h5.5"/><path d="M10.5 9v6l5-3Z"/>',
    keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><path d="M6.5 10h.01M10 10h.01M13.5 10h.01M17 10h.01M7 14h10"/>',
    key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 8.5-8.5M16 7l2.5 2.5M13.5 9.5 15.5 11.5"/>',
    layers: '<path d="m12 3.5 9 5-9 5-9-5Z"/><path d="m3 13 9 5 9-5"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5h.01"/>',
    sliders: '<path d="M5 4v6M5 14v6M12 4v2M12 10v10M19 4v9M19 17v3"/><circle cx="5" cy="12" r="2"/><circle cx="12" cy="8" r="2"/><circle cx="19" cy="15" r="2"/>',
    folder: '<path d="M3.5 6.5a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2v8.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2Z"/>',
    reset: '<path d="M4 12a8 8 0 1 0 2.6-5.9L4 8.5M4 4v4.5h4.5"/>',
    laptop: '<path d="M5 15.5v-9a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v9"/><path d="M2.5 15.5h19l-1.2 3a1.6 1.6 0 0 1-1.5 1H5.2a1.6 1.6 0 0 1-1.5-1Z"/>',
    chart: '<path d="M3.5 20h17"/><path d="M7 20v-7"/><path d="M12 20V5"/><path d="M17 20v-10"/>',
    user: '<circle cx="12" cy="8.5" r="3.6"/><path d="M5 19.5a7 7 0 0 1 14 0"/>',
  };

  function icon(name, size = 16) {
    const body = ICONS[name] || '';
    return `<svg class="icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  }

  // The Koode mark: two overlapping rounds, "together".
  function mark(size = 22) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><circle cx="9.2" cy="12" r="6.2" fill="var(--lamp)"/><circle cx="15.2" cy="12" r="5.4" fill="none" stroke="var(--text)" stroke-width="1.8"/></svg>`;
  }

  // h('div', { class: 'x', onclick }, child, 'text', ...)
  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs || {})) {
      if (value === null || value === undefined || value === false) continue;
      if (key === 'class') el.className = value;
      else if (key === 'html') el.innerHTML = value;
      else if (key === 'dataset') Object.assign(el.dataset, value);
      else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2), value);
      else if (value === true) el.setAttribute(key, '');
      else el.setAttribute(key, String(value));
    }
    for (const child of children.flat()) {
      if (child === null || child === undefined || child === false) continue;
      el.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return el;
  }

  function escapeHtml(text) {
    return String(text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function inline(text) {
    let out = escapeHtml(text);
    const codes = [];
    out = out.replace(/`([^`\n]+)`/g, (_m, code) => {
      codes.push(code);
      return `\u0000${codes.length - 1}\u0000`;
    });
    out = out
      .replace(/\[([^\]\n]+)\]\((https:\/\/[^\s)]+)\)/g, '<a href="#" data-href="$2">$1</a>')
      .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, '$1<em>$2</em>')
      .replace(/(^|[^_\w])_([^_\n]+)_(?!\w)/g, '$1<em>$2</em>');
    return out.replace(/\u0000(\d+)\u0000/g, (_m, i) => `<code>${codes[Number(i)]}</code>`);
  }

  // Tables. A line belongs to one when it begins with a bar and has another:
  // "| question | answer |". With a ruler line (| --- | --- |) second, the
  // first line holds the column heads; without one, every line is a row.
  const isTableLine = (line) => /^\s*\|.*\|/.test(line);
  const isRuler = (cells) => cells.length > 0 && cells.every((cell) => /^:?-{2,}:?$/.test(cell));

  // The cells of one table line. A bar written as \| stays inside its cell.
  function tableCells(line) {
    const body = line.trim().replace(/^\|/, '').replace(/\|$/, '');
    return body.split(/(?<!\\)\|/).map((cell) => cell.replace(/\\\|/g, '|').trim());
  }

  function tableHtml(rows) {
    const head = rows.length > 1 && isRuler(rows[1]) ? rows[0] : null;
    const body = (head ? rows.slice(2) : rows).filter((cells) => !isRuler(cells));
    const width = Math.max(...rows.map((cells) => cells.length));
    // A line break inside a cell is written <br> by the model; it is the one tag let through.
    const cell = (text) => inline(text || '').replace(/&lt;br\s*\/?&gt;/gi, '<br>');
    const line = (cells, tag) => `<tr>${Array.from({ length: width }, (_x, n) => `<${tag}>${cell(cells[n])}</${tag}>`).join('')}</tr>`;
    return `<div class="tbl"><table>${head ? `<thead>${line(head, 'th')}</thead>` : ''}<tbody>${body.map((cells) => line(cells, 'td')).join('')}</tbody></table></div>`;
  }

  // Markdown to HTML for model answers: headings, lists, quotes, tables, code,
  // emphasis. Everything is escaped first; no raw HTML passes through.
  function markdown(source) {
    const lines = String(source || '').replace(/\r\n/g, '\n').split('\n');
    const html = [];
    let list = null; // 'ul' | 'ol'
    let quote = [];
    let para = [];
    const closeList = () => {
      if (list) html.push(`</${list}>`);
      list = null;
    };
    const closePara = () => {
      if (para.length) html.push(`<p>${para.map(inline).join('<br>')}</p>`);
      para = [];
    };
    const closeQuote = () => {
      if (quote.length) html.push(`<blockquote>${quote.map(inline).join('<br>')}</blockquote>`);
      quote = [];
    };
    const closeAll = () => {
      closePara();
      closeList();
      closeQuote();
    };
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (/^```/.test(line.trim())) {
        closeAll();
        const code = [];
        i += 1;
        while (i < lines.length && !/^```/.test(lines[i].trim())) {
          code.push(lines[i]);
          i += 1;
        }
        html.push(`<pre><code>${escapeHtml(code.join('\n'))}</code></pre>`);
        continue;
      }
      if (isTableLine(line) && i + 1 < lines.length && isTableLine(lines[i + 1])) {
        closeAll();
        const rows = [];
        while (i < lines.length && isTableLine(lines[i])) {
          rows.push(tableCells(lines[i]));
          i += 1;
        }
        i -= 1;
        html.push(tableHtml(rows));
        continue;
      }
      const heading = line.match(/^(#{1,4})\s+(.*)$/);
      const bullet = line.match(/^\s*[-*•]\s+(.*)$/);
      const ordered = line.match(/^\s*\d+[.)]\s+(.*)$/);
      const quoted = line.match(/^\s*>\s?(.*)$/);
      if (!line.trim()) {
        closeAll();
      } else if (heading) {
        closeAll();
        const level = Math.min(heading[1].length + 2, 5);
        html.push(`<h${level}>${inline(heading[2])}</h${level}>`);
      } else if (quoted) {
        closePara();
        closeList();
        if (quoted[1].trim()) quote.push(quoted[1]);
      } else if (bullet || ordered) {
        closePara();
        closeQuote();
        const kind = bullet ? 'ul' : 'ol';
        if (list !== kind) {
          closeList();
          html.push(`<${kind}>`);
          list = kind;
        }
        html.push(`<li>${inline((bullet || ordered)[1])}</li>`);
      } else if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) {
        closeAll();
        html.push('<hr>');
      } else {
        closeList();
        closeQuote();
        para.push(line.trim());
      }
    }
    closeAll();
    return html.join('');
  }

  function clock(seconds) {
    const s = Math.max(0, Math.floor(seconds));
    const hrs = Math.floor(s / 3600);
    const min = Math.floor((s % 3600) / 60);
    const sec = String(s % 60).padStart(2, '0');
    return hrs ? `${hrs}:${String(min).padStart(2, '0')}:${sec}` : `${min}:${sec}`;
  }

  function duration(seconds) {
    const s = Math.round(seconds || 0);
    if (s < 60) return `${s}s`;
    const m = Math.round(s / 60);
    if (m < 60) return `${m}m`;
    return `${Math.floor(m / 60)}h ${m % 60}m`;
  }

  // Electron accelerator ("CommandOrControl+Shift+Up") to key caps (["⇧", "⌘", "↑"]).
  function keyCaps(accel, mac = true) {
    if (!accel) return [];
    const names = {
      CommandOrControl: mac ? '⌘' : 'Ctrl', Command: '⌘', Control: mac ? '⌃' : 'Ctrl', Alt: mac ? '⌥' : 'Alt',
      Shift: '⇧', Return: '↵', Up: '↑', Down: '↓', Left: '←', Right: '→', Space: 'Space', Escape: 'Esc',
      Backspace: '⌫', Delete: '⌦', Tab: '⇥', Plus: '+',
    };
    const order = { '⌃': 0, Ctrl: 0, '⌥': 1, Alt: 1, '⇧': 2, '⌘': 3 };
    const caps = accel.split('+').map((part) => names[part] || part);
    return caps.sort((a, b) => (order[a] ?? 9) - (order[b] ?? 9));
  }

  // A keydown event as an Electron accelerator, or '' if it is not a full shortcut yet.
  function eventToAccel(event) {
    const key = event.key;
    if (['Meta', 'Control', 'Alt', 'Shift', 'Dead', 'Process'].includes(key)) return '';
    const parts = [];
    if (event.metaKey || event.ctrlKey) parts.push('CommandOrControl');
    if (event.altKey) parts.push('Alt');
    if (event.shiftKey) parts.push('Shift');
    if (!parts.length || (parts.length === 1 && parts[0] === 'Shift')) return '';
    const special = {
      Enter: 'Return', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
      ' ': 'Space', Escape: 'Escape', Backspace: 'Backspace', Delete: 'Delete', Tab: 'Tab', '+': 'Plus',
    };
    let name = special[key];
    if (!name) {
      const code = event.code || '';
      if (/^Key[A-Z]$/.test(code)) name = code.slice(3);
      else if (/^Digit\d$/.test(code)) name = code.slice(5);
      else if (/^F\d{1,2}$/.test(key)) name = key;
      else {
        const byCode = {
          Backslash: '\\', Slash: '/', Comma: ',', Period: '.', Semicolon: ';', Quote: "'",
          BracketLeft: '[', BracketRight: ']', Minus: '-', Equal: '=', Backquote: '`',
        };
        name = byCode[code] || (key.length === 1 ? key.toUpperCase() : '');
      }
    }
    if (!name) return '';
    parts.push(name);
    return parts.join('+');
  }

  window.K = { icon, mark, h, escapeHtml, markdown, clock, duration, keyCaps, eventToAccel };
}());
