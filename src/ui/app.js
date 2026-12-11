const chatLog = document.getElementById('chatLog');
const chatForm = document.getElementById('chatForm');
const queryInput = document.getElementById('queryInput');
const sendBtn = document.getElementById('sendBtn');
const modeSelect = document.getElementById('modeSelect');
const strategySelect = document.getElementById('strategySelect');
const rerankerCheck = document.getElementById('rerankerCheck');
const repealedCheck = document.getElementById('repealedCheck');
const newSessionBtn = document.getElementById('newSessionBtn');
const citationsList = document.getElementById('citationsList');
const chunksList = document.getElementById('chunksList');
const citationsCount = document.getElementById('citationsCount');
const chunksCount = document.getElementById('chunksCount');
const healthBadge = document.getElementById('healthBadge');
const healthText = document.getElementById('healthText');

function getOrCreateSessionId() {
  const existing = sessionStorage.getItem('inaai_session_id');
  if (existing) return existing;
  const created = `sess-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  sessionStorage.setItem('inaai_session_id', created);
  return created;
}

let currentSessionId = getOrCreateSessionId();

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function formatAssistantHtml(text) {
  let html = escapeHtml(text);
  // Highlight **bold** dan sitasi [Nama Peraturan, ...] secara aman (setelah escapeHtml)
  html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/\[([^\]]*Pasal[^\]]+)\]/gi, '<span class="cite-inline">[$1]</span>');
  return html;
}

async function checkHealth() {
  try {
    const res = await fetch('/api/health');
    const data = await res.json();
    if (data.ok) {
      healthBadge.className = 'badge ok';
      healthText.textContent = `DB OK · ${data.chunks_indexed} chunk · ${data.pipeline_mode} · ${data.llm_provider}/${data.llm_model}`;
    } else {
      healthBadge.className = 'badge err';
      healthText.textContent = `DB Error: ${data.error}`;
    }
  } catch {
    healthBadge.className = 'badge err';
    healthText.textContent = 'Server unreachable';
  }
}

function appendUserMessage(text) {
  const empty = chatLog.querySelector('.empty-state');
  if (empty) empty.remove();

  const div = document.createElement('div');
  div.className = 'msg user';
  div.textContent = text;
  chatLog.appendChild(div);
  chatLog.scrollTop = chatLog.scrollHeight;
}

function appendLoadingMessage() {
  const div = document.createElement('div');
  div.className = 'msg assistant loading-dots';
  div.textContent = 'Menelusuri pasal regulasi & menyusun jawaban terverifikasi...';
  chatLog.appendChild(div);
  chatLog.scrollTop = chatLog.scrollHeight;
  return div;
}

function appendAssistantMessage(text, meta) {
  const div = document.createElement('div');
  div.className = 'msg assistant';

  const body = document.createElement('div');
  body.className = 'msg-body';
  body.innerHTML = formatAssistantHtml(text);
  div.appendChild(body);

  if (meta) {
    const metaEl = document.createElement('div');
    metaEl.className = 'msg-meta';

    const summary = document.createElement('span');
    summary.textContent = `${meta.pipeline_mode} (${meta.strategy}) · ${meta.latency_ms} ms · in=${meta.tokens_in}/out=${meta.tokens_out} · ${meta.model}`;
    metaEl.appendChild(summary);

    if (meta.trace && meta.trace.length > 0) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'trace-toggle';
      btn.textContent = 'Lihat trace LangGraph';

      const traceBox = document.createElement('div');
      traceBox.className = 'trace-box';
      traceBox.textContent = meta.trace.join(' -> ');

      btn.addEventListener('click', () => {
        const opened = traceBox.classList.toggle('open');
        btn.textContent = opened ? 'Sembunyikan trace' : 'Lihat trace LangGraph';
      });

      metaEl.appendChild(btn);
      metaEl.appendChild(traceBox);
    }

    div.appendChild(metaEl);
  }

  chatLog.appendChild(div);
  chatLog.scrollTop = chatLog.scrollHeight;
}

function renderCitations(citations) {
  const list = citations || [];
  citationsCount.textContent = String(list.length);

  if (list.length === 0) {
    citationsList.innerHTML = '<div class="evidence-empty">Tidak ada sitasi yang relevan untuk pertanyaan ini.</div>';
    return;
  }

  const sorted = [...list].sort((a, b) => Number(b.cited_in_answer) - Number(a.cited_in_answer));

  citationsList.innerHTML = sorted
    .map((c) => {
      const statusClass = c.status_berlaku === 'dicabut' ? 'dicabut' : 'berlaku';
      const citedBadge = c.cited_in_answer
        ? '<span class="pill berlaku">Dirujuk di Jawaban</span>'
        : '';
      return `
        <div class="card ${c.cited_in_answer ? 'cited' : ''}">
          <div class="card-header">
            <span>${escapeHtml(c.citation_label)}</span>
            <div class="pill-group">
              ${citedBadge}
              <span class="pill ${statusClass}">${escapeHtml(c.status_berlaku)}</span>
            </div>
          </div>
          <div class="scores">
            ${escapeHtml(c.bab ?? '')}${c.bagian ? ' · ' + escapeHtml(c.bagian) : ''}
            · <a href="${escapeHtml(c.url_sumber)}" target="_blank" rel="noopener">Sumber PDF</a>
          </div>
          <pre class="raw-text">${escapeHtml(c.text_raw)}</pre>
        </div>
      `;
    })
    .join('');
}

function renderChunks(chunks) {
  const list = chunks || [];
  chunksCount.textContent = String(list.length);

  if (list.length === 0) {
    chunksList.innerHTML = '<div class="evidence-empty">Tidak ada chunk yang di-retrieve.</div>';
    return;
  }

  chunksList.innerHTML = list
    .map((ch, idx) => {
      const scores = [
        ch.dense_score !== undefined ? `dense=${ch.dense_score.toFixed(4)}` : null,
        ch.lexical_score !== undefined ? `lexical=${ch.lexical_score.toFixed(4)}` : null,
        ch.rrf_score !== undefined ? `rrf=${ch.rrf_score.toFixed(4)}` : null,
        ch.rerank_score !== undefined ? `rerank=${ch.rerank_score.toFixed(4)}` : null,
      ]
        .filter(Boolean)
        .join(' | ');

      const refs =
        ch.rujukan_pasal && ch.rujukan_pasal.length > 0
          ? `Rujukan: ${escapeHtml(ch.rujukan_pasal.join(', '))}`
          : 'Rujukan: -';

      return `
        <div class="card">
          <div class="card-header">
            <span>#${idx + 1} · ${escapeHtml(ch.chunk_id)}</span>
            <div class="pill-group">
              <span class="pill source">${escapeHtml(ch.match_source)}</span>
              <span class="pill ${ch.status_berlaku === 'dicabut' ? 'dicabut' : 'berlaku'}">${escapeHtml(ch.status_berlaku)}</span>
            </div>
          </div>
          <div class="scores">${scores || 'exact/1-hop'} · ${refs}</div>
          <pre class="raw-text">${escapeHtml(ch.text)}</pre>
        </div>
      `;
    })
    .join('');
}

async function sendQuery(queryText) {
  const q = queryText.trim();
  if (!q) return;

  appendUserMessage(q);
  queryInput.value = '';
  sendBtn.disabled = true;
  const loaderEl = appendLoadingMessage();

  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: q,
        sessionId: currentSessionId,
        pipelineMode: modeSelect.value,
        strategy: strategySelect.value,
        useReranker: rerankerCheck.checked,
        includeRepealed: repealedCheck.checked,
      }),
    });

    const data = await res.json();
    loaderEl.remove();

    if (!res.ok) {
      appendAssistantMessage(`Error: ${data.error || 'Terjadi kesalahan server'}`);
      return;
    }

    appendAssistantMessage(data.answer, data.meta);
    renderCitations(data.citations);
    renderChunks(data.retrieved_chunks);
  } catch (err) {
    loaderEl.remove();
    appendAssistantMessage(`Gagal menghubungi server: ${err.message}`);
  } finally {
    sendBtn.disabled = false;
    queryInput.focus();
  }
}

chatForm.addEventListener('submit', (e) => {
  e.preventDefault();
  sendQuery(queryInput.value);
});

queryInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendQuery(queryInput.value);
  }
});

newSessionBtn.addEventListener('click', () => {
  currentSessionId = `sess-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  sessionStorage.setItem('inaai_session_id', currentSessionId);
  chatLog.innerHTML = `<div class="empty-state"><h3>Sesi Baru Dimulai</h3><p>ID Sesi: <code>${escapeHtml(currentSessionId)}</code></p></div>`;
  citationsCount.textContent = '0';
  chunksCount.textContent = '0';
  citationsList.innerHTML = '<div class="evidence-empty">Belum ada sitasi. Ajukan pertanyaan untuk melihat pasal sumber dari database.</div>';
  chunksList.innerHTML = '<div class="evidence-empty">Belum ada chunk yang di-retrieve.</div>';
});

document.querySelectorAll('.chip[data-q]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const q = btn.getAttribute('data-q');
    if (q) sendQuery(q);
  });
});

document.querySelectorAll('.tab').forEach((tabBtn) => {
  tabBtn.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach((c) => c.classList.remove('active'));
    tabBtn.classList.add('active');
    const target = tabBtn.getAttribute('data-tab');
    document.getElementById(`${target}Tab`).classList.add('active');
  });
});

checkHealth();
