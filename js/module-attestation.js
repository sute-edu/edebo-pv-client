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
CREATE TABLE IF NOT EXISTS certificates_pv (
  id bigserial PRIMARY KEY, student_id bigint NOT NULL, person_id bigint, study_plan_id bigint, group_code text, status text NOT NULL DEFAULT 'Новий',
  cert_series text, cert_number text, supplement_reg_number text UNIQUE,
  last_name_uk text, first_name_uk text, middle_name_uk text, last_name_en text, first_name_en text,
  birth_date date, gender text, id_doc_type text, id_doc_series text, id_doc_number text, rnokpp text, unzr text,
  study_form text, graduation_date date, issue_date date, additional_info text,
  edu_institution_uk text, edu_institution_en text, rector_position_uk text, rector_position_en text, rector_name_uk text, rector_name_en text,
  is_duplicate boolean DEFAULT false, is_reissue boolean DEFAULT false, duplicate_reason text, original_cert_series text, original_cert_number text,
  late_reason text, notes text, annul_reason text, annul_note text, annul_kep_at timestamptz,
  kep_vo_signed boolean DEFAULT false, kep_vo_at timestamptz, kep_rector_signed boolean DEFAULT false, kep_rector_at timestamptz,
  marks_json jsonb, validation_errors_json jsonb, created_at timestamptz DEFAULT now(),
  UNIQUE (cert_series, cert_number)
);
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
async function logAudit(action, id, value, kep = false, moduleName = 'exam_sheets') {
  try {
    await insertRow('audit_logs', { module_name: moduleName, record_id: String(id), action_type: action,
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

/* ===== Замовлення свідоцтв про закінчення ПВ (#certificates) ===== */
const CST = ['Новий', 'Перевірений', 'Підписаний відповідальною особою', 'Підписаний керівником (для вивантаження)', 'В роботі', 'Виданий (у Реєстрі)', 'Анульований'];
const [NEW, CHECKED, VO, HEAD, WORK, ISSUED, ANNULLED] = CST;
const LATE = ['Хвороба здобувача (підтверджена довідкою)', 'Перескладання випускних екзаменів', 'Виправлення персональних даних', 'Воєнний стан / форс-мажор', 'Дозвіл МОН/ДОН'];
const DUP = ['Втрата', 'Пошкодження', 'Зміна персональних даних', 'Помилка в документі'];
const INFO = 'Має право на отримання до 15 додаткових балів до конкурсного бала при вступі до ДТЕУ (Постанова КМУ № 1628)';
const EN_SUBJ = { 'Українська мова': 'Ukrainian Language', 'Математика': 'Mathematics', 'Історія України': 'History of Ukraine', 'Іноземна мова': 'Foreign Language', 'Біологія': 'Biology', 'Фізика': 'Physics', 'Хімія': 'Chemistry', 'Географія': 'Geography', 'Українська література': 'Ukrainian Literature' };
const EN_MARK = { 'Відмінно': 'Excellent', 'Добре': 'Good', 'Задовільно': 'Satisfactory' };
const PERSON_KEYS = ['birth_date', 'gender', 'id_doc_type', 'id_doc_series', 'id_doc_number', 'rnokpp', 'unzr'];
const today = () => new Date().toLocaleDateString('sv-SE');
const parse = (v, d) => { try { return (typeof v === 'string' ? JSON.parse(v) : v) || d; } catch { return d; } };

// Транслітерація за постановою КМУ № 55 від 27.01.2010
function translit(text) {
  const map = Object.fromEntries('а:a б:b в:v г:h ґ:g д:d е:e є:ie ж:zh з:z и:y і:i ї:i й:i к:k л:l м:m н:n о:o п:p р:r с:s т:t у:u ф:f х:kh ц:ts ч:ch ш:sh щ:shch ю:iu я:ia ь: ’: \':'.split(' ').map(x => x.split(':')));
  const initial = { є: 'ye', ї: 'yi', й: 'y', ю: 'yu', я: 'ya' };
  return String(text || '').toLowerCase().split(/([\s-]+)/).map(w => {
    const out = [...w.replace(/зг/g, 'zgh')].map((c, i) => (!i && initial[c]) || (map[c] ?? c)).join('');
    return out.charAt(0).toUpperCase() + out.slice(1);
  }).join('');
}

function personData(p = {}) {
  return {
    last_name_uk: p.last_name || '', first_name_uk: p.first_name || '', middle_name_uk: p.middle_name || '',
    ...Object.fromEntries(PERSON_KEYS.map(k => [k, p[k] || null]))
  };
}

function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// Друге вікно КЕП відкривається після закриття попереднього
const withKep = fn => openKepModal(() => { setTimeout(() => fn().catch(e => alert(`Помилка: ${e.message}`))); });

export async function renderCertificatesModule(workspace) {
  let db = {};
  let step = -1;
  let hideInactive = true;
  let dbError = '';

  async function load() {
    const names = ['students_pv', 'physical_persons', 'study_plans', 'exam_sheets', 'exam_results'];
    const data = await Promise.all(names.map(n => safeFetchTable(n)));
    db = Object.fromEntries(names.map((n, i) => [n, data[i]]));
    const { data: certs, error } = await supabase.from('certificates_pv').select('*').order('id', { ascending: false });
    db.certs = certs || [];
    dbError = error?.message || '';
  }
  const reload = async () => { await load(); draw(); };
  const byId = (table, id) => db[table].find(x => String(x.id) === String(id));
  const fio = c => [c.last_name_uk, c.first_name_uk, c.middle_name_uk].filter(Boolean).join(' ');
  const number = c => c.cert_number ? `${c.cert_series} ${c.cert_number}` : '—';
  const sameStudent = (c, id) => String(c.student_id) === String(id);

  function marksOf(studentId) {
    const signed = new Map(db.exam_sheets.filter(s => s.status === SIGNED).map(s => [s.id, s]));
    const best = new Map();
    db.exam_results.filter(r => sameStudent(r, studentId) && signed.has(r.sheet_id) && r.attendance_state === APPEARED && r.score >= 100).forEach(r => {
      const name = signed.get(r.sheet_id).subject_name;
      if (!best.has(name) || best.get(name) < r.score) best.set(name, r.score);
    });
    const elective = [...best.keys()].find(n => !BASE.includes(n));
    return [...BASE, elective].filter(n => best.has(n)).map(n => ({ name: n, mark: best.get(n), national: grade(best.get(n)) }));
  }

  function gatekeep(c) {
    const errors = [], warnings = [];
    const person = byId('physical_persons', c.person_id) || {};
    if (marksOf(c.student_id).length < 4) errors.push('Немає 4 підписаних КЕП відомостей (3 базові та 1 вибірковий предмет) з балом ≥ 100');
    if (person.rnokpp_status !== 'ВАЛІДНИЙ' && person.rnokpp_refusal !== true) errors.push('3.34 Код РНОКПП не валідний або не перевірявся');
    if (!c.last_name_en?.trim() || !c.first_name_en?.trim()) errors.push('Не заповнено транслітерацію прізвища та імені');
    if (!c.graduation_date || !c.issue_date) errors.push('Не заповнено дату закінчення навчання або дату видачі');
    else {
      if (c.issue_date < c.graduation_date) errors.push('Помилка 3.14: Дата видачі не може бути меншою за дату закінчення навчання');
      if (c.issue_date < today()) errors.push('Помилка 3.20: Дата видачі не може бути меншою за поточну');
      const ordered = new Date(String(c.created_at || today()).slice(0, 10));
      if (!c.is_duplicate && (ordered - new Date(c.graduation_date)) / 86400000 > 30) {
        if (c.late_reason) warnings.push('Замовлення понад 30 календарних днів: потрібен дозвіл МОН/ДОН');
        else errors.push('Помилка 3.17: Порушення строку замовлення до 30 календарних днів. Оберіть «Причина порушення термінів»');
      }
    }
    if (c.is_duplicate && !c.duplicate_reason) errors.push('Не вказано причину дубліката');
    if (!c.unzr) warnings.push('Не вказано УНЗР');
    if (!c.id_doc_number) warnings.push('Не вказано документ, що посвідчує особу');
    return { errors, warnings };
  }
  const checkHtml = r => [...r.errors.map(e => `<div style="color:#d32f2f">Помилка: ${esc(e.replace(/^Помилка /, ''))}</div>`),
    ...r.warnings.map(w => `<div style="color:#ef6c00">Попередження: ${esc(w)}</div>`)].join('') || 'Помилок не виявлено';

  // Оновлення лише якщо статус у БД не змінився
  async function patch(c, changes, action, kep = false) {
    const rows = await must(supabase.from('certificates_pv').update(changes).eq('id', c.id).eq('status', c.status).select());
    if (!rows.length) throw new Error(`Замовлення ${c.id} вже змінене іншим користувачем. Оновіть сторінку.`);
    await logAudit(action, c.id, `${fio(c)}: ${changes.status || c.status}`, kep, 'certificates_pv');
  }
  async function current(sel, allowed) {
    await load();
    const rows = sel.map(x => byId('certs', x.id)).filter(Boolean);
    if (rows.length !== sel.length || rows.some(c => !allowed.includes(c.status))) throw new Error(`Дія доступна лише для статусів: ${allowed.join(', ')}.`);
    return rows;
  }
  function assertFinished(c) {
    if (byId('students_pv', c.student_id)?.status !== 'Завершено навчання') throw new Error(`Помилка: Особа не закінчила навчання (${fio(c)})`);
  }

  function baseOrder(s) {
    const person = byId('physical_persons', s.person_id) || {};
    const graduation = s.end_date || today();
    return {
      student_id: s.id, person_id: s.person_id, study_plan_id: s.study_plan_id, group_code: s.group_code, study_form: s.study_form,
      status: NEW, ...personData(person),
      last_name_en: person.last_name_en || translit(person.last_name), first_name_en: person.first_name_en || translit(person.first_name),
      graduation_date: graduation, issue_date: graduation > today() ? graduation : today(), additional_info: INFO,
      edu_institution_uk: 'Державний торговельно-економічний університет', edu_institution_en: 'State University of Trade and Economics',
      rector_position_uk: 'Ректор', rector_position_en: 'Rector', rector_name_uk: 'Анатолій Мазаракі', rector_name_en: 'Anatolii Mazaraki',
      marks_json: marksOf(s.id)
    };
  }

  async function createOrders() {
    await load();
    if (dbError) throw new Error(dbError);
    const list = db.students_pv.filter(s => (s.graduation_eligible === true || s.status === 'Завершено навчання')
      && !db.certs.some(c => sameStudent(c, s.id) && c.status !== ANNULLED));
    if (!list.length) throw new Error('Немає слухачів для замовлення свідоцтв.');
    openModal({
      title: 'Створення замовлення зі списку слухачів', wide: true, primaryBtnText: 'СТВОРИТИ',
      bodyHtml: `<div class="table-wrap"><table><tr><th></th><th>ID картки</th><th>ПІБ</th><th>Група</th><th>Статус</th></tr>${list.map(s => {
        const p = byId('physical_persons', s.person_id) || {};
        return `<tr><td><input type="checkbox" value="${esc(s.id)}"></td><td>${esc(s.id)}</td><td>${esc([p.last_name, p.first_name, p.middle_name].filter(Boolean).join(' '))}</td><td>${esc(s.group_code)}</td><td>${esc(s.status)}</td></tr>`;
      }).join('')}</table></div>`,
      async onPrimaryClick(m) {
        const ids = [...m.querySelectorAll('input:checked')].map(i => i.value);
        if (!ids.length) { alert('Оберіть слухачів.'); return false; }
        await load();
        const orders = ids.filter(id => !db.certs.some(c => sameStudent(c, id) && c.status !== ANNULLED)).map(id => baseOrder(byId('students_pv', id)));
        if (orders.length) {
          const saved = await must(supabase.from('certificates_pv').insert(orders).select());
          for (const c of saved) await logAudit('CREATE_ORDER', c.id, fio(c), false, 'certificates_pv');
        }
        await reload();
      }
    });
  }

  function openCard(c, readOnly) {
    const ro = readOnly ? 'disabled' : '';
    const f = (key, label, type = 'text', locked = false) => `<label class="field">${label}<input name="${key}" type="${type}" value="${esc(c[key] ?? '')}" ${locked ? 'readonly' : ro}></label>`;
    const info = (label, value) => `<label class="field">${label}<input value="${esc(value ?? '')}" readonly></label>`;
    const sel = (key, label, list) => `<label class="field">${label}<select name="${key}" ${ro}><option value="">—</option>${list.map(x => `<option ${c[key] === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></label>`;
    const check = (key, label) => `<label><input type="checkbox" name="${key}" ${c[key] ? 'checked' : ''} ${ro}> ${label}</label>`;
    const block = (title, html) => `<div class="card-section"><div class="card-section-title">${title}</div><div class="card-section-body">${html}</div></div>`;
    const marks = c.status === NEW ? marksOf(c.student_id) : parse(c.marks_json, []);
    let refreshed = {};
    const modal = openModal({
      title: `Документ № ${c.id}: ${fio(c)} (${c.status})`, wide: true, primaryBtnText: readOnly ? 'ЗАКРИТИ' : 'ЗБЕРЕГТИ',
      bodyHtml: `${readOnly ? '' : '<button type="button" class="btn secondary refresh">ОНОВИТИ ПЕРСОНАЛЬНІ ДАНІ</button>'}
        ${block('1. Персональні дані', `<div class="form-grid-3">${f('last_name_uk', 'Прізвище', 'text', true)}${f('first_name_uk', 'Ім’я', 'text', true)}${f('middle_name_uk', 'По батькові', 'text', true)}</div>
          <label><input type="checkbox" class="auto" ${ro}> Транслітерувати</label>
          <div class="form-grid-3">${f('last_name_en', 'Прізвище (англ.) *')}${f('first_name_en', 'Ім’я (англ.) *')}${f('birth_date', 'Дата народження', 'date', true)}
          ${f('gender', 'Стать', 'text', true)}${f('id_doc_type', 'Тип документа', 'text', true)}${f('id_doc_series', 'Серія', 'text', true)}${f('id_doc_number', 'Номер', 'text', true)}${f('rnokpp', 'РНОКПП', 'text', true)}${f('unzr', 'УНЗР', 'text', true)}${info('ID фізособи', c.person_id)}</div>`)}
        ${block('2. Інформація про навчання', `<div class="form-grid">${info('ID картки слухача', c.student_id)}${info('Форма навчання', c.study_form)}${info('Група', c.group_code)}${info('Освітня програма', byId('study_plans', c.study_plan_id)?.plan_name)}
          ${f('graduation_date', 'Дата закінчення навчання', 'date')}${f('issue_date', 'Дата видачі *', 'date')}</div>${f('additional_info', 'Додаткова інформація')}
          <table class="kv-table"><tr><th>Предмет</th><th>Бал</th><th>Національна шкала</th></tr>${marks.map(m => `<tr><td>${esc(m.name)}</td><td>${esc(m.mark)}</td><td>${esc(m.national)}</td></tr>`).join('')}</table>`)}
        ${block('3. Заклад освіти', `<div class="form-grid">${f('edu_institution_uk', 'Назва ЗО (укр.)')}${f('edu_institution_en', 'Назва ЗО (англ.)')}${f('rector_position_uk', 'Посада керівника (укр.)')}${f('rector_position_en', 'Посада керівника (англ.)')}${f('rector_name_uk', 'ПІБ керівника (укр.)')}${f('rector_name_en', 'ПІБ керівника (англ.)')}</div>`)}
        ${block('4. Інше', `${check('is_duplicate', 'Дублікат')} ${check('is_reissue', 'Повторний')}${sel('duplicate_reason', 'Причина дубліката / повторного', DUP)}${sel('late_reason', 'Причина порушення термінів', LATE)}${f('notes', 'Примітка')}
          ${c.annul_reason ? info('Причина анулювання', `${c.annul_reason}. ${c.annul_note || ''}`) : ''}<b>Результат перевірки</b>${c.validation_errors_json ? checkHtml(parse(c.validation_errors_json, { errors: [], warnings: [] })) : '<div>Перевірка не виконувалась</div>'}`)}`,
      async onPrimaryClick(m) {
        if (readOnly) return true;
        const keys = ['last_name_en', 'first_name_en', 'graduation_date', 'issue_date', 'additional_info', 'edu_institution_uk', 'edu_institution_en', 'rector_position_uk', 'rector_position_en', 'rector_name_uk', 'rector_name_en', 'duplicate_reason', 'late_reason', 'notes'];
        const changes = { ...refreshed, ...Object.fromEntries(keys.map(k => [k, m.querySelector(`[name="${k}"]`).value.trim() || null])) };
        ['is_duplicate', 'is_reissue'].forEach(k => { changes[k] = m.querySelector(`[name="${k}"]`).checked; });
        const [row] = await current([c], [NEW]);
        await patch(row, { ...changes, marks_json: marks, validation_errors_json: null }, 'EDIT_ORDER');
        await reload();
      }
    });
    const el = k => modal.querySelector(`[name="${k}"]`);
    const auto = () => ['last', 'first'].forEach(n => { el(`${n}_name_en`).value = translit(el(`${n}_name_uk`).value); });
    modal.querySelector('.auto').addEventListener('change', e => { if (e.target.checked) auto(); });
    modal.querySelector('.refresh')?.addEventListener('click', async () => {
      await load();
      const person = byId('physical_persons', c.person_id);
      if (!person) return alert('Картку фізичної особи не знайдено.');
      refreshed = personData(person);
      Object.entries(refreshed).forEach(([k, v]) => { if (el(k)) el(k).value = v ?? ''; });
      if (modal.querySelector('.auto').checked) auto();
    });
  }

  async function bulkEdit(sel) {
    await current(sel, [NEW]);
    const fields = { issue_date: 'Дата видачі', rector_position_uk: 'Посада керівника (укр.)', rector_position_en: 'Посада керівника (англ.)', rector_name_uk: 'ПІБ керівника (укр.)', rector_name_en: 'ПІБ керівника (англ.)', late_reason: 'Причина порушення термінів', notes: 'Примітка' };
    const modal = openModal({
      title: `Редагувати декілька (${sel.length})`,
      bodyHtml: `<label class="field">Поле<select name="key">${Object.entries(fields).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
        <label class="field">Нове значення<span class="value"></span></label>`,
      async onPrimaryClick(m) {
        const key = m.querySelector('[name="key"]').value;
        const value = m.querySelector('[name="value"]').value.trim();
        if (!value && key !== 'notes') { alert('Вкажіть значення.'); return false; }
        for (const c of await current(sel, [NEW])) await patch(c, { [key]: value || null, validation_errors_json: null }, 'BULK_EDIT');
        await reload();
      }
    });
    const key = modal.querySelector('[name="key"]');
    const sync = () => {
      modal.querySelector('.value').innerHTML = key.value === 'late_reason'
        ? `<select name="value">${LATE.map(x => `<option>${esc(x)}</option>`).join('')}</select>`
        : `<input name="value" type="${key.value === 'issue_date' ? 'date' : 'text'}">`;
    };
    key.addEventListener('change', sync);
    sync();
  }

  async function prepare(sel) {
    const report = [];
    for (const c of await current(sel, [NEW])) {
      const result = gatekeep(c);
      await patch(c, { validation_errors_json: result, marks_json: marksOf(c.student_id), status: result.errors.length ? NEW : CHECKED }, 'PREPARE');
      report.push(`<div class="card-section"><div class="card-section-title">${esc(fio(c))}</div><div class="card-section-body">${checkHtml(result)}</div></div>`);
    }
    await reload();
    openModal({ title: 'Результат перевірки', wide: true, primaryBtnText: 'ЗАКРИТИ', bodyHtml: report.join('') });
  }

  async function signVO(sel) {
    await current(sel, [CHECKED]);
    withKep(async () => {
      for (const row of await current(sel, [CHECKED])) {
        await load(); // свіжі номери перед кожним присвоєнням
        const c = byId('certs', row.id);
        const { errors } = gatekeep(c);
        if (errors.length) throw new Error(`${fio(c)}: ${errors.join('; ')}`);
        const series = `ПВ${c.issue_date.slice(2, 4)}`;
        const max = (list, floor) => Math.max(floor, ...list.map(Number).filter(Number.isFinite)) + 1;
        await patch(c, {
          status: VO, kep_vo_signed: true, kep_vo_at: new Date().toISOString(), cert_series: series,
          cert_number: String(max(db.certs.filter(x => x.cert_series === series).map(x => x.cert_number), 0)).padStart(6, '0'),
          supplement_reg_number: String(max(db.certs.map(x => x.supplement_reg_number), 434883))
        }, 'SIGN_KEP_VO', true);
      }
      await reload();
    });
  }

  async function signHead(sel) {
    await current(sel, [VO]);
    withKep(async () => {
      for (const c of await current(sel, [VO])) await patch(c, { status: HEAD, kep_rector_signed: true, kep_rector_at: new Date().toISOString() }, 'SIGN_KEP_HEAD', true);
      await reload();
    });
  }

  async function exportXml(sel) {
    const rows = await current(sel, [HEAD, WORK]);
    const x = v => String(v ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[ch]));
    const name = (tag, uk, en) => `      <${tag} uk="${x(uk)}" en="${x(en)}" />`;
    const body = rows.map(c => [
      '  <request>',
      `    <group uk="${x(c.group_code)}" en="${x(translit(c.group_code).toUpperCase())}" />`,
      `    <time_education>${c.study_form === 'Дистанційна' ? 1 : 0}</time_education>`,
      `    <graduated>${dateUA(c.graduation_date)}</graduated>`,
      `    <issued>${dateUA(c.issue_date)}</issued>`,
      '    <student>',
      name('last_name', c.last_name_uk, c.last_name_en),
      name('first_name', c.first_name_uk, c.first_name_en),
      name('middle_name', c.middle_name_uk, translit(c.middle_name_uk)),
      `      <birthday>${c.birth_date ? dateUA(c.birth_date) : ''}</birthday>`,
      `      <sex>${c.gender === 'Жіноча' ? 1 : 0}</sex>`,
      `      <ipn>${x(c.rnokpp)}</ipn>`,
      '      <payment>1</payment>',
      '      <marks>',
      ...parse(c.marks_json, []).map(m => `        <discipline name="${x(m.name)}" mark="${x(m.mark)}" national_mark="${x(m.national)}" />`),
      '      </marks>', '    </student>', '  </request>'
    ].join('\n'));
    download(`certificates_${today()}.xml`, `<?xml version="1.0" encoding="UTF-8"?>\n<requests>\n${body.join('\n')}\n</requests>\n`, 'application/xml;charset=utf-8');
    for (const c of rows.filter(r => r.status === HEAD)) await patch(c, { status: WORK }, 'EXPORT_XML');
    await reload();
  }

  async function exportCsv(sel) {
    const rows = await current(sel, [HEAD, WORK, ISSUED]);
    const keys = ['id', 'student_id', 'person_id', 'status', 'cert_series', 'cert_number', 'supplement_reg_number', 'last_name_uk', 'first_name_uk', 'middle_name_uk', 'last_name_en', 'first_name_en', ...PERSON_KEYS, 'group_code', 'study_form', 'graduation_date', 'issue_date', 'is_duplicate', 'original_cert_series', 'original_cert_number'];
    const zeros = ['cert_number', 'supplement_reg_number', 'rnokpp', 'id_doc_number', 'unzr', 'original_cert_number'];
    const cell = (k, v) => {
      let text = String(v ?? '');
      if (zeros.includes(k) && /^\d+$/.test(text)) return `="${text}"`;
      if (/^[=+\-@]/.test(text)) text = `'${text}`;
      return `"${text.replace(/"/g, '""')}"`;
    };
    download(`certificates_${today()}.csv`, '\uFEFF' + [keys.join(';'), ...rows.map(c => keys.map(k => cell(k, c[k])).join(';'))].join('\r\n'), 'text/csv;charset=utf-8');
  }

  const doc = (orientation, html) => `<style>@page{size:A4 ${orientation};margin:12mm} .x{font:11pt 'Times New Roman',serif;color:#000} .x h2,.x h3,.x .c{text-align:center} .x table{width:100%;border-collapse:collapse} .x th,.x td{border:1px solid #000;padding:3px}</style><div class="x">${html}</div>`;

  async function journal(sel) {
    await load();
    const ids = new Set(sel.map(c => c.id));
    const rows = db.certs.filter(c => [WORK, ISSUED].includes(c.status) && (!ids.size || ids.has(c.id)));
    if (!rows.length) throw new Error('Немає документів у статусах «В роботі» чи «Виданий».');
    openDocExportWindow('Журнал видачі', doc('landscape', `<h3>ЖУРНАЛ ВИДАЧІ СВІДОЦТВ ПРО ЗАКІНЧЕННЯ ПІДГОТОВЧОГО ВІДДІЛЕННЯ<br>Державний торговельно-економічний університет</h3>
      <table><tr><th>№</th><th>Серія, номер</th><th>Рег. № додатка</th><th>ПІБ</th><th>Група</th><th>Дата видачі</th><th>Ознака</th><th>Дата отримання</th><th>Підпис отримувача</th></tr>
      ${rows.map((c, i) => `<tr><td>${i + 1}</td><td>${esc(number(c))}</td><td>${esc(c.supplement_reg_number)}</td><td>${esc(fio(c))}</td><td>${esc(c.group_code)}</td><td>${dateUA(c.issue_date)}</td><td>${c.is_duplicate ? 'Дублікат' : 'Оригінал'}</td><td></td><td></td></tr>`).join('')}</table>
      <p>Відповідальна особа: ______________</p>`), 'Журнал_видачі');
  }

  async function register(sel) {
    const rows = await current(sel, [WORK]);
    rows.forEach(assertFinished);
    for (const c of rows) await patch(c, { status: ISSUED }, 'REGISTER');
    await reload();
  }

  async function annul(sel) {
    await current(sel, [WORK, ISSUED]);
    openModal({
      title: 'Анулювання свідоцтва', primaryBtnText: 'ПІДПИСАТИ КЕП',
      bodyHtml: '<label class="field">Причина анулювання *<input name="reason"></label><label class="field">Примітка *<input name="note"></label>',
      onPrimaryClick(m) {
        const reason = m.querySelector('[name="reason"]').value.trim();
        const note = m.querySelector('[name="note"]').value.trim();
        if (!reason || !note) { alert('Вкажіть причину та примітку.'); return false; }
        setTimeout(() => withKep(async () => {
          const [c] = await current(sel, [WORK, ISSUED]);
          await patch(c, { status: ANNULLED, annul_reason: reason, annul_note: note, annul_kep_at: new Date().toISOString() }, 'ANNUL', true);
          await reload();
        }));
      }
    });
  }

  async function restore(sel) {
    await current(sel, [ANNULLED]);
    withKep(async () => {
      const [c] = await current(sel, [ANNULLED]);
      assertFinished(c);
      if (db.certs.some(x => x.id !== c.id && sameStudent(x, c.student_id) && x.status !== ANNULLED && !x.is_duplicate && !c.is_duplicate)) throw new Error('Для слухача вже є інше чинне замовлення.');
      await patch(c, { status: ISSUED, annul_reason: null, annul_note: null, annul_kep_at: null }, 'UNANNUL', true);
      await reload();
    });
  }

  async function duplicate(sel) {
    const [source] = await current(sel, [ISSUED]);
    openModal({
      title: `Дублікат свідоцтва ${number(source)}`, primaryBtnText: 'ЗАМОВИТИ',
      bodyHtml: `<label class="field">Причина *<select name="reason">${DUP.map(x => `<option>${x}</option>`).join('')}</select></label>`,
      async onPrimaryClick(m) {
        const [c] = await current(sel, [ISSUED]);
        if (db.certs.some(x => x.is_duplicate && sameStudent(x, c.student_id) && ![ISSUED, ANNULLED].includes(x.status))) throw new Error('Дублікат уже в обробці.');
        const student = byId('students_pv', c.student_id);
        if (!student) throw new Error('Картку слухача не знайдено.');
        const saved = await must(supabase.from('certificates_pv').insert({
          ...baseOrder(student), graduation_date: c.graduation_date, is_duplicate: true,
          duplicate_reason: m.querySelector('[name="reason"]').value, original_cert_series: c.cert_series, original_cert_number: c.cert_number,
          late_reason: null
        }).select().single());
        await logAudit('ORDER_DUPLICATE', saved.id, `Дублікат до ${number(c)}`, false, 'certificates_pv');
        await reload();
      }
    });
  }

  async function printCertificate(sel) {
    const [c] = await current(sel, [VO, HEAD, WORK, ISSUED, ANNULLED]);
    const both = (uk, en) => `${esc(uk)}<br><i>${esc(en)}</i>`;
    const head = `${c.status === ANNULLED ? '<h2>АНУЛЬОВАНО / ANNULLED</h2>' : ''}<div class="c">${both('УКРАЇНА', 'UKRAINE')}<br>${both(c.edu_institution_uk, c.edu_institution_en)}</div>`;
    const who = `<h2>${both(fio(c), `${c.last_name_en} ${c.first_name_en}`)}</h2>`;
    const id = `<p>${both(`Серія та номер: ${number(c)}. Реєстраційний номер додатка: ${c.supplement_reg_number}. ID документа: ${c.id}`, `Series and number: ${translit(c.cert_series).toUpperCase()} ${c.cert_number}. Supplement registration number: ${c.supplement_reg_number}`)}</p>`;
    const sign = `<p>${both(`${c.rector_position_uk} ______________ ${c.rector_name_uk}`, `${c.rector_position_en} ${c.rector_name_en}`)}</p><p>Дата видачі / Date of issue: ${dateUA(c.issue_date)}<br>${c.kep_rector_signed ? 'Підписано КЕП керівника' : 'Проєкт: без КЕП керівника'}</p>`;
    openDocExportWindow(`Свідоцтво ${number(c)}`, doc('portrait', `${head}<h2>${both('СВІДОЦТВО', 'CERTIFICATE')}</h2>${c.is_duplicate ? `<h3>${both(`ДУБЛІКАТ (первинне: ${c.original_cert_series} ${c.original_cert_number})`, 'DUPLICATE')}</h3>` : ''}${who}
      <p class="c">${both(`закінчив(ла) ${dateUA(c.graduation_date)} підготовче відділення «Відкритий шлях до вищої освіти»`, 'has completed the preparatory department programme')}</p>${id}${sign}
      <div style="page-break-before:always"></div>${head}<h3>${both('ДОДАТОК ДО СВІДОЦТВА', 'CERTIFICATE SUPPLEMENT')}</h3>${who}${id}
      <table><tr><th>${both('Дисципліна', 'Subject')}</th><th>${both('Бал', 'Score')}</th><th>${both('Оцінка', 'Grade')}</th></tr>
      ${parse(c.marks_json, []).map(m => `<tr><td>${both(m.name, EN_SUBJ[m.name] || translit(m.name))}</td><td>${esc(m.mark)}</td><td>${both(m.national, EN_MARK[m.national] || '')}</td></tr>`).join('')}</table>
      <p>${both(c.additional_info, c.additional_info === INFO ? 'Entitled to up to 15 additional points to the competitive score for admission to SUTE (CMU Resolution No. 1628)' : '')}</p>${sign}`), `Свідоцтво_${c.cert_series}_${c.cert_number}`);
  }

  function draw() {
    const title = document.createElement('h2');
    title.className = 'page-title';
    title.textContent = 'Замовлення свідоцтв про закінчення ПВ';
    const note = document.createElement('div');
    if (dbError) {
      note.className = 'warn-note';
      note.textContent = `Таблиця certificates_pv недоступна: ${dbError}. Виконайте SQL із початку модуля.`;
    }
    const rows = db.certs.map(c => ({ ...c, active: c.status !== ANNULLED }));
    const steps = renderStepper(CST.map(label => ({ label, count: rows.filter(c => c.status === label).length })), step, i => {
      step = step === i ? -1 : i;
      if (CST[step] === ANNULLED) hideInactive = false;
      draw();
    });
    const act = (label, fn, min = 1, max = Infinity) => ({ label, min, max, onClick: async sel => { try { await fn(sel); } catch (e) { alert(e.message.startsWith('Помилка') ? e.message : `Помилка: ${e.message}`); } } });
    const table = renderEdeboTable({
      title: 'Реєстр замовлень свідоцтв', hideInactive,
      onToggleInactive: v => { hideInactive = v; draw(); },
      rows: rows.filter(c => step < 0 || c.status === CST[step]),
      columns: [
        { key: 'id', label: 'ID', render: c => `<a href="#" class="cert-link" data-id="${esc(c.id)}">${esc(c.id)}</a>` },
        { key: 'kep', label: 'КЕП ВО / Кер.', render: c => badge(c.kep_vo_signed) + badge(c.kep_rector_signed) },
        { key: 'fio', label: 'ПІБ', render: c => esc(fio(c)) },
        { key: 'group_code', label: 'Група' },
        { key: 'number', label: 'Серія, номер', render: c => esc(number(c)) },
        { key: 'supplement_reg_number', label: 'Рег. № додатка' },
        { key: 'issue_date', label: 'Дата видачі', render: c => dateUA(c.issue_date) },
        { key: 'kind', label: 'Ознака', render: c => c.is_duplicate ? 'Дублікат' : c.is_reissue ? 'Повторний' : '—' },
        { key: 'status', label: 'Статус' }
      ],
      actions: [
        act('Створити замовлення зі списку слухачів', createOrders, 0),
        act('Редагувати документ', async sel => { const [c] = await current(sel, [NEW]); openCard(c, false); }, 1, 1),
        act('Редагувати декілька', bulkEdit, 2),
        act('Підготувати', prepare),
        act('Повернути у статус «Новий»', async sel => {
          for (const c of await current(sel, [CHECKED])) await patch(c, { status: NEW, validation_errors_json: null }, 'RETURN_NEW');
          await reload();
        }),
        act('Підписати КЕП ВО', signVO),
        act('Підписати КЕП Керівника', signHead),
        act('Вивантажити XML', exportXml),
        act('Вивантажити CSV по полях', exportCsv),
        act('Звіт «Журнал видачі» (А4 Landscape)', journal, 0),
        act('В реєстр', register),
        act('Анулювати', annul, 1, 1),
        act('Деанулювати', restore, 1, 1),
        act('Замовити дублікат', duplicate, 1, 1),
        act('Друк електронного свідоцтва та додатка (А4)', printCertificate, 1, 1)
      ]
    });
    table.addEventListener('click', e => {
      const link = e.target.closest('.cert-link');
      if (!link) return;
      e.preventDefault();
      openCard(byId('certs', link.dataset.id), true);
    });
    workspace.replaceChildren(title, note, steps, table);
  }

  await reload();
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
