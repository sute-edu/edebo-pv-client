/* SQL (виконати один раз у Supabase → SQL Editor):
CREATE TABLE IF NOT EXISTS exam_sheets (
  id bigserial PRIMARY KEY, sheet_number text UNIQUE NOT NULL, exam_type text NOT NULL,
  group_id bigint, group_code text NOT NULL, subject_name text NOT NULL,
  exam_date date NOT NULL, exam_time time NOT NULL, study_form text, location text NOT NULL,
  commission_head_name text NOT NULL, commission_head_degree text, commission_head_position text,
  commission_members text, status text NOT NULL DEFAULT 'Призначений (Заплановано)',
  kep_head_signed boolean DEFAULT false, kep_dept_signed boolean DEFAULT false,
  signed_at timestamptz, source_sheet_id bigint, created_at timestamptz DEFAULT now()
);
CREATE TABLE IF NOT EXISTS exam_results (
  id bigserial PRIMARY KEY, sheet_id bigint NOT NULL REFERENCES exam_sheets(id) ON DELETE CASCADE,
  student_id bigint NOT NULL, attendance_state text, score int CHECK (score BETWEEN 0 AND 200),
  note text, UNIQUE (sheet_id, student_id)
);
ALTER TABLE students_pv ADD COLUMN IF NOT EXISTS graduation_eligible boolean DEFAULT false;
*/
import { supabase, insertRow } from './supabase-client.js';
import { escapeHtml as esc, renderStepper, renderEdeboTable, openModal, openKepModal, bindPersonLinks } from './ui-components.js';

const ST = ['Призначений (Заплановано)', 'Проводиться / Внесення оцінок', 'Заповнений (Перевірено)', 'Підписаний КЕП (Затверджено)', 'Скасований / Анульований'];
const [PLANNED, RUNNING, FILLED, SIGNED, CANCELLED] = ST;
const PRIMARY = 'Первинний';
const RETAKE = 'Перескладання';
const BASE = ['Українська мова', 'Математика', 'Історія України'];
const APPEARED = 'З’явився';
const VALID = 'Не з’явився (поважна)';
const INVALID = 'Не з’явився (неповажна)';
const BARRED = 'Не допущений';
const STATES = [APPEARED, VALID, INVALID, BARRED];
// Поріг недопуску: частка Н/Я серед позначок Я та Н/Я (змініть за внутрішнім положенням)
const ABSENCE_LIMIT = 0.5;

const dateUA = d => d ? String(d).slice(0, 10).split('-').reverse().join('.') : '—';
const badge = f => `<span class="status-icon ${f ? '' : 'off'}">${f ? '✓' : '–'}</span>`;
const grade = s => s === null || s === undefined || s === '' ? '—'
  : s >= 180 ? 'Відмінно' : s >= 150 ? 'Добре' : s >= 100 ? 'Задовільно' : 'Незадовільно (не склав)';
const needsRetake = r => r.attendance_state === VALID || (r.attendance_state === APPEARED && r.score !== null && r.score < 100);
const isComplete = r => STATES.includes(r.attendance_state) && (r.attendance_state !== APPEARED || (Number.isInteger(r.score) && r.score >= 0 && r.score <= 200));

function stats(rows) {
  const came = rows.filter(r => r.attendance_state === APPEARED && Number.isInteger(r.score));
  const count = g => came.filter(r => grade(r.score) === g).length;
  return {
    total: rows.length, came: came.length, passed: came.filter(r => r.score >= 100).length,
    a: count('Відмінно'), b: count('Добре'), c: count('Задовільно'),
    failed: came.filter(r => r.score < 100).length,
    absent: rows.filter(r => r.attendance_state === VALID || r.attendance_state === INVALID).length,
    barred: rows.filter(r => r.attendance_state === BARRED).length,
    avg: came.length ? (came.reduce((n, r) => n + r.score, 0) / came.length).toFixed(1) : '—'
  };
}
const statsText = s => `Всього: ${s.total} | З’явилися: ${s.came} | Склали: ${s.passed} (Відмінно ${s.a} / Добре ${s.b} / Задовільно ${s.c}) | Не склали: ${s.failed} | Не з’явилися: ${s.absent} | Не допущені: ${s.barred} | Середній бал: ${s.avg}`;

async function must(query) {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data;
}
async function safeFetchTable(table, orderBy = 'id', ascending = true) {
  try { return await must(supabase.from(table).select('*').order(orderBy, { ascending })) || []; }
  catch { return []; }
}
async function logAudit(action, id, value, kep = false) {
  try {
    await insertRow('audit_logs', { module_name: 'exam_sheets', record_id: String(id), action_type: action,
      new_value: value, user_full_name: 'Ісіков Ярослав Андрійович', kep_signature_used: kep });
  } catch { /* аудит не блокує основну дію */ }
}

export async function renderExamsModule(workspace) {
  let db = {};
  let step = -1;
  let hideInactive = true;
  let search = '';
  let groupFilter = '';
  let dbError = '';

  async function load() {
    const names = ['exam_results', 'study_groups', 'students_pv', 'physical_persons', 'disciplines', 'attendance_records', 'applications'];
    const data = await Promise.all(names.map(n => safeFetchTable(n)));
    db = Object.fromEntries(names.map((n, i) => [n, data[i]]));
    const { data: sheets, error } = await supabase.from('exam_sheets').select('*').order('id', { ascending: false });
    db.sheets = sheets || [];
    dbError = error?.message || '';
  }
  const reload = async () => { await load(); draw(); };
  const run = fn => async sel => { try { await fn(sel[0]); } catch (e) { alert(`Помилка: ${e.message}`); } };
  const resultsOf = id => db.exam_results.filter(r => r.sheet_id === id);
  const studentOf = id => db.students_pv.find(s => String(s.id) === String(id));
  const personOf = s => db.physical_persons.find(p => String(p.id) === String(s?.person_id));
  const nameOf = s => { const p = personOf(s); return p ? [p.last_name, p.first_name, p.middle_name].filter(Boolean).join(' ') : '—'; };
  const groupStudents = g => db.students_pv.filter(s => s.group_code === g.group_code && s.status === 'Навчається');
  const electiveOf = (s, g) => db.applications.find(a => String(a.id) === String(s.application_id))?.elective_subject || g.elective_subject;
  const subjectsOf = g => [...BASE, ...new Set(groupStudents(g).map(s => electiveOf(s, g)).concat(g.elective_subject)
    .filter(x => x && !BASE.includes(x) && !x.startsWith('Міжпредметний')))];
  const barredByAttendance = id => {
    const marks = db.attendance_records.filter(a => String(a.student_id) === String(id) && ['Я', 'Н/Я'].includes(a.status));
    return marks.length > 0 && marks.filter(a => a.status === 'Н/Я').length / marks.length >= ABSENCE_LIMIT;
  };

  // Свіжий стан із БД: захист від змін у підписаній чи скасованій відомості
  async function fresh(id, allowed) {
    await load();
    const sheet = db.sheets.find(s => s.id === id);
    if (!sheet || !allowed.includes(sheet.status)) throw new Error(`Дія недоступна для статусу «${sheet?.status || 'не знайдено'}».`);
    return sheet;
  }
  async function setSheet(id, patch, action, note, kep = false) {
    await must(supabase.from('exam_sheets').update(patch).eq('id', id));
    await logAudit(action, id, note, kep);
    await reload();
  }

  function nextNumber() {
    const year = new Date().getFullYear();
    const max = Math.max(0, ...db.sheets.filter(s => s.sheet_number.includes(`-${year}/`)).map(s => Number(s.sheet_number.split('/')[1]) || 0));
    return `ВЕ-${year}/${String(max + 1).padStart(4, '0')}`;
  }

  function openCreate(source) {
    const field = (label, html) => `<label class="field">${label}${html}</label>`;
    const input = (name, type = 'text', value = '') => `<input name="${name}" type="${type}" value="${esc(value)}">`;
    const modal = openModal({
      title: source ? `Перескладання за відомістю ${source.sheet_number}` : 'Призначення екзамену (формування відомості)',
      wide: true, primaryBtnText: 'СФОРМУВАТИ ВІДОМІСТЬ',
      bodyHtml: `
        <div class="card-section"><div class="card-section-title">Блок А. Організаційні параметри</div><div class="card-section-body form-grid">
          ${field('Тип екзамену *', `<select name="type"><option value="${PRIMARY}">Первинний випускний екзамен (основна сесія)</option><option value="${RETAKE}">Повторне складання (перескладання / додаткова відомість)</option></select>`)}
          ${field('Навчальна група *', `<select name="group"><option value="">— оберіть —</option>${db.study_groups.map(g => `<option value="${esc(g.id)}">${esc(g.group_code)} — ${esc(g.study_form)}</option>`).join('')}</select>`)}
          ${field('Екзаменаційна дисципліна *', '<select name="subject"></select>')}
          ${field('Дата екзамену *', input('date', 'date'))}
          ${field('Час початку *', input('time', 'time'))}
          ${field('<span class="place-label">Місце проведення *</span>', input('location'))}
          ${field('Реєстраційний номер відомості', `<input value="${esc(nextNumber())}" disabled>`)}
        </div></div>
        <div class="card-section"><div class="card-section-title">Блок Б. Екзаменаційна комісія</div><div class="card-section-body form-grid">
          ${field('Голова комісії (Екзаменатор), ПІБ *', input('head', 'text', source?.commission_head_name || ''))}
          ${field('Науковий ступінь / вчене звання *', input('degree', 'text', source?.commission_head_degree || ''))}
          ${field('Посада *', input('position', 'text', source?.commission_head_position || ''))}
          ${field('Члени комісії / Асистенти (через кому)', input('members', 'text', source?.commission_members || ''))}
        </div></div><p class="error"></p>`,
      async onPrimaryClick(m) {
        const v = n => m.querySelector(`[name="${n}"]`).value.trim();
        const fail = text => { m.querySelector('.error').textContent = text; return false; };
        await load();
        const group = db.study_groups.find(g => String(g.id) === v('group'));
        const type = v('type'), subject = v('subject'), date = v('date'), time = v('time'), location = v('location');
        if (!group || !subject || !date || !time || !location || !v('head') || !v('degree') || !v('position')) return fail('Заповніть усі обов’язкові поля (*).');

        const active = db.sheets.filter(s => s.status !== CANCELLED);
        const same = active.filter(s => s.group_code === group.group_code && s.subject_name === subject);
        if (type === PRIMARY && same.some(s => s.exam_type === PRIMARY)) return fail('Первинний екзамен з цього предмета для групи вже існує. Оберіть «Повторне складання».');
        if (type === RETAKE && same.some(s => s.exam_type === RETAKE && s.status !== SIGNED)) return fail('Уже є незакрита відомість перескладання з цього предмета.');

        const planId = group.study_plan_id || groupStudents(group)[0]?.study_plan_id;
        const hours = Number(db.disciplines.find(d => String(d.study_plan_id) === String(planId) && d.subject_name === subject)?.hours_count || 0);
        if (hours < 90) return fail(`Дисципліна «${subject}» має ${hours} ауд. год. Потрібно щонайменше 90 (п. 19 Постанови № 1628).`);

        let students = groupStudents(group).filter(s => BASE.includes(subject) || electiveOf(s, group) === subject);
        if (type === RETAKE) {
          // Для кожного слухача враховується лише остання заповнена спроба
          const done = same.filter(s => [FILLED, SIGNED].includes(s.status)).sort((a, b) => a.id - b.id);
          const last = new Map(done.flatMap(s => resultsOf(s.id)).map(r => [String(r.student_id), r]));
          const ids = source ? new Set(resultsOf(source.id).filter(needsRetake).map(r => String(r.student_id))) : null;
          students = students.filter(s => last.has(String(s.id)) && needsRetake(last.get(String(s.id))) && (!ids || ids.has(String(s.id))));
        }
        if (!students.length) return fail('Немає слухачів зі статусом «Навчається», які підлягають включенню до відомості.');

        const clashes = active.filter(s => s.exam_date === date && String(s.exam_time).slice(0, 5) === time
          && (s.group_code === group.group_code || s.location.trim().toLowerCase() === location.toLowerCase()));
        if (clashes.length && !confirm(`Конфлікт розкладу: ${clashes.map(s => `${s.sheet_number} (${s.group_code}, ${s.location})`).join('; ')}. Все одно створити?`)) return false;

        const sheet = await must(supabase.from('exam_sheets').insert({
          sheet_number: nextNumber(), exam_type: type, group_id: group.id, group_code: group.group_code, subject_name: subject,
          exam_date: date, exam_time: time, study_form: group.study_form, location, commission_head_name: v('head'),
          commission_head_degree: v('degree'), commission_head_position: v('position'), commission_members: v('members'),
          status: PLANNED, source_sheet_id: source?.id || null
        }).select().single());
        try {
          await must(supabase.from('exam_results').insert(students.map(s => ({
            sheet_id: sheet.id, student_id: s.id, attendance_state: barredByAttendance(s.id) ? BARRED : null
          }))));
        } catch (e) {
          await supabase.from('exam_sheets').delete().eq('id', sheet.id);
          throw e;
        }
        await logAudit('CREATE_EXAM', sheet.id, `${sheet.sheet_number}: ${subject}, ${group.group_code}, слухачів ${students.length}`);
        await reload();
      }
    });

    const el = n => modal.querySelector(`[name="${n}"]`);
    const sync = () => {
      const g = db.study_groups.find(x => String(x.id) === el('group').value);
      el('subject').innerHTML = (g ? subjectsOf(g) : []).map(s => `<option>${esc(s)}</option>`).join('');
      const remote = g?.study_form === 'Дистанційна';
      modal.querySelector('.place-label').textContent = remote ? 'Посилання на відеоконференцію / прокторинг *' : 'Корпус та номер аудиторії *';
      el('location').placeholder = remote ? 'https://zoom.us/j/…' : 'Корпус А, ауд. 312';
    };
    el('group').addEventListener('change', sync);
    if (source) {
      el('type').value = RETAKE;
      el('group').value = String(db.study_groups.find(g => g.group_code === source.group_code)?.id ?? '');
    }
    sync();
    if (source) {
      el('subject').value = source.subject_name;
      ['type', 'group', 'subject'].forEach(n => { el(n).disabled = true; });
    }
  }

  function openEditor(sheet, readOnly = false) {
    const rows = resultsOf(sheet.id).sort((a, b) => nameOf(studentOf(a.student_id)).localeCompare(nameOf(studentOf(b.student_id)), 'uk'));
    const off = readOnly ? 'disabled' : '';
    let dirty = false;
    const modal = openModal({
      title: `Відомість ${sheet.sheet_number}: ${sheet.subject_name}, ${sheet.group_code}`,
      wide: true, primaryBtnText: readOnly ? 'ЗАКРИТИ' : 'ЗБЕРЕГТИ',
      bodyHtml: `<p>${dateUA(sheet.exam_date)} ${esc(String(sheet.exam_time).slice(0, 5))} · ${esc(sheet.location)} · ${esc(sheet.status)}</p>
        <div class="table-wrap"><table><thead><tr><th>№ з/п</th><th>ID картки</th><th>ПІБ слухача</th><th>Стан явки</th><th>Бал (100–200)</th><th>Національна шкала</th><th>Примітка</th></tr></thead><tbody>
        ${rows.map((r, i) => {
          const s = studentOf(r.student_id);
          const locked = r.attendance_state === BARRED;
          return `<tr data-i="${i}"><td>${i + 1}</td><td>${esc(r.student_id)}</td>
            <td><a href="#" class="person-link" data-person-id="${esc(s?.person_id)}">${esc(nameOf(s))}</a></td>
            <td><select class="state" ${off || (locked ? 'disabled' : '')}><option value="">— не заповнено —</option>${STATES.map(x => `<option ${x === r.attendance_state ? 'selected' : ''}>${x}</option>`).join('')}</select>
              ${locked && !readOnly ? '<button type="button" class="btn secondary unlock">РОЗБЛОКУВАТИ</button>' : ''}</td>
            <td><input class="score" type="number" min="0" max="200" step="1" style="width:70px" value="${esc(r.score ?? '')}" ${off || (r.attendance_state === APPEARED ? '' : 'disabled')}></td>
            <td class="grade">${grade(r.score)}</td>
            <td><input class="note" value="${esc(r.note || '')}" ${off}></td></tr>`;
        }).join('')}</tbody></table></div><div class="warn-note summary"></div><p class="error"></p>`,
      async onPrimaryClick(m) {
        if (readOnly) return true;
        const data = read();
        if (data.some(r => r.score !== null && !(Number.isInteger(r.score) && r.score >= 0 && r.score <= 200))) {
          m.querySelector('.error').textContent = 'Бал має бути цілим числом від 0 до 200.';
          return false;
        }
        await fresh(sheet.id, [PLANNED, RUNNING, FILLED]);
        await must(supabase.from('exam_results').upsert(data, { onConflict: 'sheet_id,student_id' }));
        await setSheet(sheet.id, { status: RUNNING }, 'SAVE_GRADES', `Збережено оцінки: ${sheet.sheet_number}`);
      }
    });
    const trs = [...modal.querySelectorAll('tbody tr')];
    const read = () => trs.map((tr, i) => {
      const state = tr.querySelector('.state').value || null;
      const raw = tr.querySelector('.score').value;
      return { sheet_id: sheet.id, student_id: rows[i].student_id, attendance_state: state,
        score: state === APPEARED && raw !== '' ? Number(raw) : null, note: tr.querySelector('.note').value.trim() };
    });
    const recalc = () => {
      const data = read();
      trs.forEach((tr, i) => { tr.querySelector('.grade').textContent = grade(data[i].score); });
      modal.querySelector('.summary').textContent = statsText(stats(data));
    };
    modal.addEventListener('input', e => {
      const tr = e.target.closest('tbody tr');
      if (!tr) return;
      dirty = true;
      const score = tr.querySelector('.score');
      score.disabled = tr.querySelector('.state').value !== APPEARED;
      if (score.disabled) score.value = '';
      recalc();
    });
    modal.addEventListener('click', e => {
      if (!e.target.classList.contains('unlock')) return;
      const tr = e.target.closest('tr');
      const reason = prompt('Номер і дата довідки деканату про допуск:');
      if (!reason?.trim()) return;
      tr.querySelector('.note').value = `Допущений: ${reason.trim()}`;
      tr.querySelector('.state').disabled = false;
      tr.querySelector('.state').value = '';
      e.target.remove();
      dirty = true;
      recalc();
    });
    // Картка особи закриває поточне вікно, тому попереджаємо про незбережені дані
    modal.addEventListener('click', e => {
      if (e.target.closest('.person-link') && dirty && !confirm('Незбережені оцінки буде втрачено. Відкрити картку особи?')) {
        e.preventDefault();
        e.stopPropagation();
      }
    }, true);
    bindPersonLinks(modal);
    recalc();
  }

  function assertComplete(sheet) {
    const rows = resultsOf(sheet.id);
    const empty = rows.filter(r => !isComplete(r));
    if (!rows.length || empty.length) throw new Error(`Незаповнені рядки (${empty.length}): ${empty.map(r => nameOf(studentOf(r.student_id))).join(', ') || 'список порожній'}`);
  }

  async function closeSheet(row) {
    const sheet = await fresh(row.id, [PLANNED, RUNNING]);
    assertComplete(sheet);
    await setSheet(sheet.id, { status: FILLED }, 'CLOSE_SHEET', `Закрито відомість ${sheet.sheet_number}`);
  }

  async function cascade(sheetId) {
    await load();
    const signed = new Set(db.sheets.filter(s => s.status === SIGNED).map(s => s.id));
    for (const { student_id } of resultsOf(sheetId)) {
      const passed = new Set(db.exam_results
        .filter(r => signed.has(r.sheet_id) && String(r.student_id) === String(student_id) && r.attendance_state === APPEARED && r.score >= 100)
        .map(r => db.sheets.find(s => s.id === r.sheet_id).subject_name));
      if (BASE.every(x => passed.has(x)) && [...passed].some(x => !BASE.includes(x))) {
        await must(supabase.from('students_pv').update({ graduation_eligible: true }).eq('id', student_id));
        await logAudit('GRADUATION_ELIGIBLE', sheetId, `Слухач ${student_id} допущений до отримання свідоцтва`, true);
      }
    }
    await reload();
  }

  async function signSheet(row) {
    assertComplete(await fresh(row.id, [FILLED]));
    alert('Крок 1 із 2: КЕП голови комісії.');
    openKepModal(() => {
      // Друге вікно відкриваємо після закриття першого
      setTimeout(() => {
        alert('Крок 2 із 2: КЕП завідувача підготовчого відділення.');
        openKepModal(() => run(async () => {
          assertComplete(await fresh(row.id, [FILLED]));
          await setSheet(row.id, { status: SIGNED, kep_head_signed: true, kep_dept_signed: true, signed_at: new Date().toISOString() },
            'SIGN_KEP', `Підписано КЕП відомість ${row.sheet_number}`, true);
          await cascade(row.id);
        })([]));
      });
    });
  }

  async function makeRetake(row) {
    const sheet = await fresh(row.id, [FILLED, SIGNED]);
    if (!resultsOf(sheet.id).some(needsRetake)) throw new Error('У відомості немає слухачів із балом < 100 або поважною неявкою.');
    openCreate(sheet);
  }

  async function cancelSheet(row) {
    // Підписану відомість не анулюємо: виправлення лише через перескладання
    const sheet = await fresh(row.id, [PLANNED, RUNNING, FILLED]);
    if (!confirm(`Анулювати екзамен за відомістю ${sheet.sheet_number}?`)) return;
    await setSheet(sheet.id, { status: CANCELLED }, 'CANCEL_EXAM', `Анульовано ${sheet.sheet_number}`);
  }

  function printSheet(s) {
    const rows = resultsOf(s.id);
    const sign = (role, ok, name) => `<p>${role}: ${esc(name)} ______________ ${ok ? `Підписано КЕП ${dateUA(s.signed_at)}` : '(не підписано)'}</p>`;
    openDocExportWindow(`Відомість ${s.sheet_number}`, `
      <style>@page{size:A4 portrait;margin:15mm} .x{font:12pt 'Times New Roman',serif;color:#000} .x h3,.x .c{text-align:center} .x table{width:100%;border-collapse:collapse} .x th,.x td{border:1px solid #000;padding:3px 5px}</style>
      <div class="x"><div class="c">МІНІСТЕРСТВО ОСВІТИ І НАУКИ УКРАЇНИ<br>ДЕРЖАВНИЙ ТОРГОВЕЛЬНО-ЕКОНОМІЧНИЙ УНІВЕРСИТЕТ<br>Підготовче відділення «Відкритий шлях до вищої освіти»</div>
      <h3>ЕКЗАМЕНАЦІЙНА ВІДОМІСТЬ ОБЛІКУ УСПІШНОСТІ<br>№ ${esc(s.sheet_number)}${s.status === CANCELLED ? ' (АНУЛЬОВАНА)' : ''}</h3>
      <p>Дисципліна: <b>${esc(s.subject_name)}</b>. Група: ${esc(s.group_code)}. Тип: ${esc(s.exam_type)}.<br>Дата і час: ${dateUA(s.exam_date)} ${esc(String(s.exam_time).slice(0, 5))}. Місце: ${esc(s.location)}.</p>
      <p>Голова комісії: ${esc(s.commission_head_name)}, ${esc(s.commission_head_degree)}, ${esc(s.commission_head_position)}.<br>Члени комісії: ${esc(s.commission_members || '—')}.</p>
      <table><tr><th>№</th><th>ПІБ слухача</th><th>Стан явки</th><th>Бал</th><th>Оцінка</th><th>Примітка</th></tr>
      ${rows.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(nameOf(studentOf(r.student_id)))}</td><td>${esc(r.attendance_state || '')}</td><td>${esc(r.score ?? '')}</td><td>${r.score === null ? '' : grade(r.score)}</td><td>${esc(r.note || '')}</td></tr>`).join('')}</table>
      <p>${statsText(stats(rows))}</p>
      ${sign('Голова комісії', s.kep_head_signed, s.commission_head_name)}${sign('Завідувач ПВ', s.kep_dept_signed, '')}</div>`, `Відомість_${s.sheet_number}`);
  }

  function draw() {
    const title = document.createElement('h2');
    title.className = 'page-title';
    title.textContent = 'Відомості випускних екзаменів';

    const bar = document.createElement('div');
    bar.className = 'sg-toolbar';
    bar.innerHTML = `${dbError ? `<div class="warn-note">Таблиця exam_sheets недоступна: ${esc(dbError)}. Виконайте SQL із початку module-attestation.js.</div>` : ''}
      <div class="sg-filters"><label>Пошук <input type="text" class="q" placeholder="№, група, предмет, голова комісії" value="${esc(search)}"></label>
      <label>Група <select class="g"><option value="">Усі</option>${db.study_groups.map(g => `<option ${g.group_code === groupFilter ? 'selected' : ''}>${esc(g.group_code)}</option>`).join('')}</select></label></div>`;
    bar.querySelector('.q').addEventListener('change', e => { search = e.target.value; draw(); });
    bar.querySelector('.g').addEventListener('change', e => { groupFilter = e.target.value; draw(); });

    const q = search.trim().toLowerCase();
    const pool = db.sheets.filter(s => (!groupFilter || s.group_code === groupFilter)
      && (!q || [s.sheet_number, s.group_code, s.subject_name, s.commission_head_name].join(' ').toLowerCase().includes(q)))
      .map(s => ({ ...s, active: s.status !== CANCELLED }));
    const steps = renderStepper(ST.map(label => ({ label, count: pool.filter(s => s.status === label).length })), step, i => {
      step = step === i ? -1 : i;
      if (ST[step] === CANCELLED) hideInactive = false;
      draw();
    });

    const one = (label, fn) => ({ label, min: 1, max: 1, onClick: run(fn) });
    const table = renderEdeboTable({
      title: 'Реєстр екзаменаційних відомостей',
      hideInactive,
      onToggleInactive: v => { hideInactive = v; draw(); },
      rows: pool.filter(s => step < 0 || s.status === ST[step]),
      columns: [
        { key: 'sheet_number', label: 'ID / № відомості', render: r => `${esc(r.id)} / <a href="#" class="sheet-link" data-id="${esc(r.id)}">${esc(r.sheet_number)}</a>` },
        { key: 'kep', label: 'КЕП', render: r => badge(r.kep_head_signed && r.kep_dept_signed) },
        { key: 'exam_type', label: 'Тип' },
        { key: 'group_code', label: 'Група' },
        { key: 'subject_name', label: 'Екзаменаційна дисципліна' },
        { key: 'exam_date', label: 'Дата / Час', render: r => `${dateUA(r.exam_date)} ${esc(String(r.exam_time).slice(0, 5))}` },
        { key: 'location', label: 'Місце / Посилання', render: r => /^https?:\/\//i.test(r.location)
          ? `<a href="${esc(r.location)}" target="_blank" rel="noopener">${esc(r.location)}</a>` : esc(r.location) },
        { key: 'commission_head_name', label: 'Голова комісії' },
        { key: 'filled', label: 'Заповнено / Усього', render: r => {
          const rows = resultsOf(r.id);
          return `${rows.filter(isComplete).length} / ${rows.length} (сер. ${stats(rows).avg})`;
        } },
        { key: 'status', label: 'Статус відомості' }
      ],
      actions: [
        { label: 'Створити екзамен (сформувати відомість)', min: 0, onClick: run(async () => { await load(); openCreate(); }) },
        one('Внести / Редагувати оцінки вручну', async r => openEditor(await fresh(r.id, [PLANNED, RUNNING, FILLED]))),
        one('Перевірити заповнення та закрити відомість', closeSheet),
        one('Підписати відомість КЕП (Голова комісії + Завідувач ПВ)', signSheet),
        one('Сформувати відомість перескладання', makeRetake),
        one('Скасувати / Анулювати екзамен', cancelSheet),
        one('Друк «Екзаменаційної відомості обліку успішності» (А4)', async r => printSheet(r))
      ]
    });
    table.addEventListener('click', e => {
      const link = e.target.closest('.sheet-link');
      if (!link) return;
      e.preventDefault();
      openEditor(db.sheets.find(s => String(s.id) === link.dataset.id), true);
    });
    workspace.replaceChildren(title, steps, bar, table);
  }

  await reload();
}

export async function renderCertificatesModule(workspace) {
  workspace.innerHTML = `<h2 class="page-title">Замовлення свідоцтв про закінчення ПВ</h2>
    <div class="warn-note">Модуль буде реалізовано наступним кроком.</div>`;
}

function openDocExportWindow(title, htmlContent, docFileName) {
  const win = window.open('', '_blank', 'width=1024,height=840');
  if (!win) {
    alert('Дозвольте спливаючі вікна у браузері для перегляду та друку документа.');
    return;
  }
  const safeName = docFileName.replace(/[^\w\u0400-\u04FF.-]+/g, '_');
  const toolbar = `
    <div class="no-print" style="position:sticky;top:0;z-index:100;background:#e0f7fa;border-bottom:1px solid #00acc1;padding:8px 14px;display:flex;gap:8px;justify-content:flex-end;font-family:Roboto,Arial,sans-serif;">
      <button type="button" onclick="window.print()" style="background:#00bcd4;color:#fff;border:0;padding:6px 14px;font-weight:bold;cursor:pointer;text-transform:uppercase;font-size:12px;">ДРУКУВАТИ / ЗБЕРЕГТИ PDF</button>
      <button type="button" id="btn-export-doc" style="background:#00acc1;color:#fff;border:0;padding:6px 14px;font-weight:bold;cursor:pointer;text-transform:uppercase;font-size:12px;">ЗАВАНТАЖИТИ .DOC</button>
      <button type="button" onclick="window.close()" style="background:#757575;color:#fff;border:0;padding:6px 14px;font-weight:bold;cursor:pointer;text-transform:uppercase;font-size:12px;">ЗАКРИТИ</button>
    </div>`;
  const script = `
    <script>
      document.getElementById('btn-export-doc').addEventListener('click', function () {
        var clone = document.documentElement.cloneNode(true);
        var tb = clone.querySelector('.no-print');
        if (tb) tb.remove();
        var sc = clone.querySelectorAll('script');
        sc.forEach(function (s) { s.remove(); });
        var docHtml = '<!DOCTYPE html><html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">' + clone.innerHTML + '</html>';
        var blob = new Blob(['\\ufeff', docHtml], { type: 'application/msword;charset=utf-8' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = '${safeName}.doc';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      });
    <\/script>`;

  const finalHtml = htmlContent
    .replace('<body>', `<body>${toolbar}`)
    .replace('</body>', `${script}</body>`);

  win.document.open();
  win.document.write(finalHtml);
  win.document.close();
  win.document.title = title;
}
