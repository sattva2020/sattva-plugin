// Sattva: UserPromptSubmit hook. When the app reports on child sessions (<side-sessions-event>), ask the model to
// sort them with the sattva:sessions skill before it answers. Any other prompt, or any error → silent, exit 0.
// The skill must come through the Skill tool: only then is ${CLAUDE_SKILL_DIR} in its commands filled in.
// Off switch: SATTVA_SESSIONS=off in Claude Code's environment. SATTVA_GATES=off does not touch this hook.
// Silent too in an orchestrator that handed its role on: its id stands under a `heir:` key of sattva-sessions.json.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

if (String(process.env.SATTVA_SESSIONS).toLowerCase() === 'off') process.exit(0);
const CONTEXT = 'Sattva: до ответа на событие вызови навык sattva:sessions (Skill tool) и разбери дочерние сессии.';

// Any failure — no git, no file, not JSON — is «not handed over»: the event is sorted as before.
function handedOver(input) {
  try {
    const own = typeof input.session_id === 'string' && /^local_/.test(input.session_id) ? input.session_id : null;
    const id = process.env.CLAUDE_CODE_HOST_SESSION_ID || own; // the app's id of this session
    if (!id || typeof input.cwd !== 'string' || !input.cwd) return false;
    const r = spawnSync('git', ['-C', input.cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8', windowsHide: true, timeout: 3000 });
    if (r.status !== 0) return false;
    const store = JSON.parse(readFileSync(join(r.stdout.trim(), 'sattva-sessions.json'), 'utf8'));
    return Object.entries(store).some(([key, ids]) => key.startsWith('heir:') && Array.isArray(ids) && ids.includes(id));
  } catch {
    return false;
  }
}

// The event is a prompt that starts with the tag, after the system reminders the app puts in front of it; a tag quoted
// in a report, a summary or a paste is not the event. hooks/economy.ts has the same test.
function isSideEvent(prompt) {
  let t = prompt.trimStart();
  while (t.startsWith('<system-reminder>')) {
    const end = t.indexOf('</system-reminder>');
    if (end < 0) return false;
    t = t.slice(end + '</system-reminder>'.length).trimStart();
  }
  return t.startsWith('<side-sessions-event>');
}

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => { raw += c; });
process.stdin.on('end', () => {
  try {
    const input = JSON.parse(raw);
    const prompt = String(input.prompt ?? '');
    if (isSideEvent(prompt) && !handedOver(input)) {
      process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: CONTEXT } }));
    }
  } catch { /* not our event */ }
  process.exit(0);
});
