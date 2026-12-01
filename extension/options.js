// Settings page: the Notion key lives in chrome.storage.local and never reaches the website.
const $ = s => document.querySelector(s);
function say(text, bad) { $('#status').textContent = text; $('#status').classList.toggle('bad', !!bad); }
chrome.storage.local.get('notionKey').then(({ notionKey }) => { if (notionKey) say('a key is saved.'); });
$('#save').addEventListener('click', async () => {
  const key = $('#key').value.trim();
  if (!key) { say('paste a key first.', true); return; }
  say('checking with notion...');
  try {
    const res = await fetch('https://api.notion.com/v1/users/me', { headers: { Authorization: 'Bearer ' + key, 'Notion-Version': '2022-06-28' } });
    if (!res.ok) { say('notion did not accept that key (' + res.status + ').', true); return; }
  } catch (e) { say('could not reach notion. Are you online?', true); return; }
  await chrome.storage.local.set({ notionKey: key });
  $('#key').value = '';
  say('saved. Open a new tab to see your study card.');
});
$('#clear').addEventListener('click', async () => { await chrome.storage.local.remove('notionKey'); say('key removed.'); });
