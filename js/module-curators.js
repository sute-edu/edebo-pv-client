import { supabase, insertRow, updateRow } from './supabase-client.js';
import { escapeHtml, openModal, bindPersonLinks } from './ui-components.js';
import { openPersonFormModal } from './module-persons.js';

const FACULTIES = [
  'Факультет торгівлі та маркетингу',
  'Факультет економіки, менеджменту та психології',
  'Факультет фінансів та обліку',
  'Факультет міжнародної торгівлі та права',
  'Факультет інформаційних технологій',
  'Факультет ресторанно-готельного та туристичного бізнесу'
];

const COURSES = [
  'Бакалавр 2 курс',
  'Бакалавр 3 курс',
  'Бакалавр 4 курс',
  'Магістр 1 курс',
  'Магістр 2 курс'
];

const DEFAULT_SENIOR_CURATOR = 'Ісіков Ярослав Андрійович';

function personName(p) {
  return p ? [p.last_name, p.first_name, p.middle_name].filter(Boolean).join(' ') : '—';
}

function statusBadge(flag) {
  return `<span class="status-icon ${flag ? '' : 'off'}">${flag ? '✓' : '–'}</span>`;
}

function formatDateUA(dateStr) {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return String(dateStr);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}.${mm}.${yyyy}`;
}

async function logAudit(actionType, recordId, newValue) {
  try {
    await insertRow('audit_logs', {
      module_name: 'curator_assignments',
      record_id: String(recordId),
      action_type: actionType,
      new_value: newValue,
      user_full_name: DEFAULT_SENIOR_CURATOR,
      kep_signature_used: false
    });
  } catch {
    // Журнал аудиту не блокує основну операцію
  }
}

async function safeFetchTable(table, orderBy = 'id', ascending = false) {
  try {
    const { data, error } = await supabase.from(table).select('*').order(orderBy, { ascending });
    if (error) return [];
    return data || [];
  } catch {
    return [];
  }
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

/**
 * Підмодуль 2. «Графік чергувань та кураторських годин» (#curator-schedule)
 * Табельно-графіковий облік робочого часу наставників із прямим збереженням у curator_schedule.
 */
export async function renderCuratorScheduleModule(workspace) {
  const pageTitle = 'Графік чергувань та кураторських годин';

  const ACTIVITY_META = {
    PK: { code: 'ПК', dbCode: 'ПК', label: 'Чергування у Приймальній комісії ПВ', defaultHours: 4, badgeClass: 'sched-badge-pk' },
    KG: { code: 'КГ', dbCode: 'КГ', label: 'Проведення кураторської години', defaultHours: 1.5, badgeClass: 'sched-badge-kg' },
    GR: { code: 'ГР', dbCode: 'ГР', label: 'Супровід поселення / гуртожиток', defaultHours: 2, badgeClass: 'sched-badge-gr' },
    V:  { code: 'В',  dbCode: 'В',  label: 'Вихідний / звільнений через сесію', defaultHours: 0, badgeClass: 'sched-badge-v' }
  };

  const UA_MONTHS = [
    'Січень', 'Лютий', 'Березень', 'Квітень', 'Травень', 'Червень',
    'Липень', 'Серпень', 'Вересень', 'Жовтень', 'Листопад', 'Грудень'
  ];

  const UA_WEEKDAYS_SHORT = ['Нд', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
  const WEEKDAY_OPTIONS = [
    { val: 1, label: 'Понеділок' },
    { val: 2, label: 'Вівторок' },
    { val: 3, label: 'Середа' },
    { val: 4, label: 'Четвер' },
    { val: 5, label: 'П’ятниця' }
  ];

  const now = new Date();
  let selectedMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  let activityFilter = 'ALL'; // ALL | ПК | КГ | ГР

  let assignments = [];
  let groups = [];
  let students = [];
  let apps = [];
  let scheduleRows = [];

  function getCuratorKey(rec) {
    if (rec.person_id) return `p:${rec.person_id}`;
    return `n:${String(rec.curator_full_name || '').trim().toLowerCase()}`;
  }

  function getMonthMeta(ym) {
    const [yStr, mStr] = String(ym || '2027-03').split('-');
    const year = Number(yStr) || now.getFullYear();
    const month = Number(mStr) || (now.getMonth() + 1); // 1..12
    const daysInMonth = new Date(year, month, 0).getDate();
    const days = [];
    for (let d = 1; d <= daysInMonth; d++) {
      const dt = new Date(year, month - 1, d);
      const dow = dt.getDay(); // 0=Нд, 6=Сб
      const iso = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      days.push({
        day: d,
        dayStr: String(d).padStart(2, '0'),
        iso,
        dow,
        dowLabel: UA_WEEKDAYS_SHORT[dow],
        isWeekend: dow === 0 || dow === 6
      });
    }
    return {
      year,
      month,
      monthName: UA_MONTHS[month - 1] || '',
      firstIso: `${year}-${String(month).padStart(2, '0')}-01`,
      lastIso: `${year}-${String(month).padStart(2, '0')}-${String(daysInMonth).padStart(2, '0')}`,
      days
    };
  }

  function getBadgeClass(code) {
    if (code === 'ПК') return 'sched-badge-pk';
    if (code === 'КГ') return 'sched-badge-kg';
    if (code === 'ГР') return 'sched-badge-gr';
    if (code === 'В') return 'sched-badge-v';
    return '';
  }

  function getDefaultHours(code) {
    if (code === 'ПК') return 4;
    if (code === 'КГ') return 1.5;
    if (code === 'ГР') return 2;
    return 0;
  }

  async function loadData() {
    const meta = getMonthMeta(selectedMonth);
    const [aData, gData, sRes, appRes, schedRes] = await Promise.all([
      safeFetchTable('curator_assignments', 'id', false),
      safeFetchTable('study_groups', 'group_code', true),
      supabase.from('students_pv').select('id, application_id, group_code, status'),
      supabase.from('applications').select('id, needs_dormitory'),
      supabase
        .from('curator_schedule')
        .select('*')
        .gte('work_date', meta.firstIso)
        .lte('work_date', meta.lastIso)
    ]);

    assignments = aData;
    groups = gData;
    students = sRes.data || [];
    apps = appRes.data || [];
    scheduleRows = schedRes.error ? [] : (schedRes.data || []);
  }

  function buildActiveCuratorsRoster() {
    const map = new Map();
    for (const rec of assignments) {
      if (rec.is_active !== true) continue;
      const key = getCuratorKey(rec);
      if (!map.has(key)) {
        map.set(key, {
          key,
          profile: rec,
          groupCodes: []
        });
      }
      const entry = map.get(key);
      if (!rec.group_code) {
        entry.profile = rec;
      } else if (!entry.groupCodes.includes(rec.group_code)) {
        entry.groupCodes.push(rec.group_code);
      }
    }

    const list = [...map.values()];
    list.sort((a, b) => {
      const aName = a.profile.curator_full_name || '';
      const bName = b.profile.curator_full_name || '';
      if (aName === DEFAULT_SENIOR_CURATOR && bName !== DEFAULT_SENIOR_CURATOR) return -1;
      if (bName === DEFAULT_SENIOR_CURATOR && aName !== DEFAULT_SENIOR_CURATOR) return 1;
      return aName.localeCompare(bName, 'uk');
    });
    return list;
  }

  function findSlot(curatorKey, workDate) {
    return scheduleRows.find(r => r.curator_key === curatorKey && r.work_date === workDate) || null;
  }

  function hasDormStudentsInGroups(groupCodes) {
    if (!groupCodes || groupCodes.length === 0) return false;
    const appMap = new Map(apps.map(a => [Number(a.id), a]));
    return students.some(s => {
      if (s.status !== 'Навчається' || !groupCodes.includes(s.group_code)) return false;
      const app = appMap.get(Number(s.application_id));
      return app?.needs_dormitory === true;
    });
  }

  /**
   * Модальне вікно редагування слота дня для конкретного куратора
   */
  function openSlotModal(curatorEntry, dayObj) {
    const existing = findSlot(curatorEntry.key, dayObj.iso);
    const currentCode = existing?.activity_code || '';
    const currentHours = existing?.hours_count ?? (currentCode ? getDefaultHours(currentCode) : 0);
    const currentGroup = existing?.group_code || curatorEntry.groupCodes[0] || '';
    const currentFormat = existing?.work_format || 'Очно';
    const currentTopic = existing?.topic || '';

    // Сортування груп: спершу закріплені за цим куратором
    const sortedGroups = [...groups].sort((a, b) => {
      const aMine = curatorEntry.groupCodes.includes(a.group_code) ? 0 : 1;
      const bMine = curatorEntry.groupCodes.includes(b.group_code) ? 0 : 1;
      if (aMine !== bMine) return aMine - bMine;
      return String(a.group_code).localeCompare(String(b.group_code), 'uk');
    });

    const groupOpts = sortedGroups.map(g => {
      const mark = curatorEntry.groupCodes.includes(g.group_code) ? ' [закріплена]' : '';
      return `<option value="${escapeHtml(g.group_code)}" ${currentGroup === g.group_code ? 'selected' : ''}>${escapeHtml(g.group_code)} — ${escapeHtml(g.group_name || '')}${mark}</option>`;
    }).join('');

    const modal = openModal({
      title: `Слот графіка: ${curatorEntry.profile.curator_full_name} (${formatDateUA(dayObj.iso)}, ${dayObj.dowLabel})`,
      primaryBtnText: 'ЗБЕРЕГТИ',
      bodyHtml: `
        <label class="field">Код активності *
          <select name="activity_code">
            <option value="" ${currentCode === '' ? 'selected' : ''}>— Очистити клітинку —</option>
            <option value="ПК" ${currentCode === 'ПК' ? 'selected' : ''}>ПК — Чергування у Приймальній комісії ПВ</option>
            <option value="КГ" ${currentCode === 'КГ' ? 'selected' : ''}>КГ — Проведення кураторської години</option>
            <option value="ГР" ${currentCode === 'ГР' ? 'selected' : ''}>ГР — Супровід поселення / гуртожиток</option>
            <option value="В" ${currentCode === 'В' ? 'selected' : ''}>В — Вихідний / звільнений через сесію</option>
          </select>
        </label>
        <div class="form-grid">
          <label class="field">Кількість годин
            <input type="number" step="0.5" min="0" name="hours_count" value="${escapeHtml(currentHours)}">
          </label>
          <label class="field">Формат проведення
            <select name="work_format">
              <option value="Очно" ${currentFormat === 'Очно' ? 'selected' : ''}>Очно</option>
              <option value="Дистанційно" ${currentFormat === 'Дистанційно' ? 'selected' : ''}>Дистанційно</option>
            </select>
          </label>
        </div>
        <label class="field">Група ПВ
          <select name="group_code">
            <option value="">— не прив’язано —</option>
            ${groupOpts}
          </select>
        </label>
        <label class="field">Тема заходу / примітка чергування
          <input name="topic" value="${escapeHtml(currentTopic)}" placeholder="Наприклад: Консультування вступників у ПК, перевірка скан-копій">
        </label>
        <p class="error"></p>
      `,
      async onPrimaryClick() {
        const code = modal.querySelector('[name="activity_code"]').value;
        if (!code) {
          if (existing) {
            await supabase.from('curator_schedule').delete().eq('id', existing.id);
            await logAudit('SCHEDULE_CLEAR_SLOT', curatorEntry.key, `Очищено слот ${dayObj.iso} для ${curatorEntry.profile.curator_full_name}`);
          }
          await loadData();
          draw();
          return;
        }

        const hours_count = Number(modal.querySelector('[name="hours_count"]').value) || 0;
        const work_format = modal.querySelector('[name="work_format"]').value;
        const group_code = modal.querySelector('[name="group_code"]').value || null;
        const topic = modal.querySelector('[name="topic"]').value.trim() || null;

        const payload = {
          curator_key: curatorEntry.key,
          curator_full_name: curatorEntry.profile.curator_full_name,
          work_date: dayObj.iso,
          activity_code: code,
          hours_count,
          group_code,
          work_format,
          topic
        };

        const { error } = await supabase
          .from('curator_schedule')
          .upsert(payload, { onConflict: 'curator_key,work_date' });
        if (error) throw error;

        await logAudit(
          'SCHEDULE_SAVE_SLOT',
          curatorEntry.key,
          `Збережено ${code} (${hours_count} год) на ${dayObj.iso} для ${curatorEntry.profile.curator_full_name}`
        );
        await loadData();
        draw();
      }
    });

    const codeSel = modal.querySelector('[name="activity_code"]');
    const hoursInp = modal.querySelector('[name="hours_count"]');
    codeSel.addEventListener('change', () => {
      hoursInp.value = String(getDefaultHours(codeSel.value));
    });
  }

  /**
   * Модальне вікно «Майстер автозаповнення графіка»
   */
  function openAutoFillModal(roster, meta) {
    if (roster.length === 0) {
      alert('Активні куратори відсутні. Спершу додайте наставників у розділі «Закріплення кураторів груп».');
      return;
    }

    const weekdayOpts = WEEKDAY_OPTIONS.map(w =>
      `<option value="${w.val}" ${w.val === 3 ? 'selected' : ''}>${w.label}</option>`
    ).join('');

    openModal({
      title: `Майстер автозаповнення графіка — ${meta.monthName} ${meta.year}`,
      primaryBtnText: 'ЗАПОВНИТИ ГРАФІК',
      bodyHtml: `
        <div class="info-note">
          Алгоритм рівномірно (round-robin) розподілить чергування <b>ПК</b> по робочих днях (Пн–Пт), призначить кураторські години <b>КГ</b> для груп та за потреби додасть супровід гуртожитку <b>ГР</b>.
        </div>
        <div class="form-grid">
          <label class="field">Тривалість зміни в ПК (год)
            <input type="number" step="0.5" min="0.5" name="pk_hours" value="4">
          </label>
          <label class="field">Тривалість кураторської години (год)
            <input type="number" step="0.5" min="0.5" name="kg_hours" value="1.5">
          </label>
        </div>
        <label class="field">День тижня проведення кураторських годин (КГ)
          <select name="kg_weekday">${weekdayOpts}</select>
        </label>
        <label class="checkbox-inline" style="margin-top:6px;">
          <input type="checkbox" name="plan_gr" checked>
          Планувати супровід гуртожитку (ГР) 1 раз на 2 тижні для кураторів, у групах яких є слухачі з needs_dormitory = true
        </label>
        <label class="checkbox-inline">
          <input type="checkbox" name="overwrite" checked>
          Перезаписати існуючі позначки за цей місяць
        </label>
        <p class="error"></p>
      `,
      async onPrimaryClick(m) {
        const pkHours = Number(m.querySelector('[name="pk_hours"]').value) || 4;
        const kgHours = Number(m.querySelector('[name="kg_hours"]').value) || 1.5;
        const kgWeekday = Number(m.querySelector('[name="kg_weekday"]').value) || 3;
        const planGr = m.querySelector('[name="plan_gr"]').checked;
        const overwrite = m.querySelector('[name="overwrite"]').checked;

        if (overwrite) {
          const { error: delErr } = await supabase
            .from('curator_schedule')
            .delete()
            .gte('work_date', meta.firstIso)
            .lte('work_date', meta.lastIso);
          if (delErr) throw delErr;
        }

        const existingSet = overwrite
          ? new Set()
          : new Set(scheduleRows.map(r => `${r.curator_key}|${r.work_date}`));

        const toInsert = [];
        const occupied = new Set(); // key|iso
        const workDays = meta.days.filter(d => !d.isWeekend);

        // 1. Кураторські години (КГ) у вибраний день тижня
        const curatorsWithGroups = roster.filter(c => c.groupCodes.length > 0);
        for (const day of workDays) {
          if (day.dow !== kgWeekday) continue;
          for (const c of curatorsWithGroups) {
            const slotKey = `${c.key}|${day.iso}`;
            if (existingSet.has(slotKey) || occupied.has(slotKey)) continue;
            toInsert.push({
              curator_key: c.key,
              curator_full_name: c.profile.curator_full_name,
              work_date: day.iso,
              activity_code: 'КГ',
              hours_count: kgHours,
              group_code: c.groupCodes[0] || null,
              work_format: 'Дистанційно',
              topic: 'Адаптаційна кураторська година: організація навчання та підготовка до НМТ'
            });
            occupied.add(slotKey);
          }
        }

        // 2. Супровід гуртожитку (ГР) 1 раз на 2 тижні (1-й і 3-й робочі п'ятничні/четвергові слоти)
        if (planGr) {
          const dormCurators = curatorsWithGroups.filter(c => hasDormStudentsInGroups(c.groupCodes));
          const grCandidates = workDays.filter(d => d.dow === (kgWeekday === 4 ? 2 : 4));
          const grDates = grCandidates.filter((_, idx) => idx % 2 === 0);
          for (const day of grDates) {
            for (const c of dormCurators) {
              const slotKey = `${c.key}|${day.iso}`;
              if (existingSet.has(slotKey) || occupied.has(slotKey)) continue;
              toInsert.push({
                curator_key: c.key,
                curator_full_name: c.profile.curator_full_name,
                work_date: day.iso,
                activity_code: 'ГР',
                hours_count: 2,
                group_code: c.groupCodes[0] || null,
                work_format: 'Очно',
                topic: 'Супровід проживання та побутові питання слухачів у гуртожитку'
              });
              occupied.add(slotKey);
            }
          }
        }

        // 3. Чергування ПК по всіх робочих днях (round-robin без накладок в один день)
        let rrIdx = 0;
        for (const day of workDays) {
          let chosen = null;
          for (let attempt = 0; attempt < roster.length; attempt++) {
            const candidate = roster[(rrIdx + attempt) % roster.length];
            const slotKey = `${candidate.key}|${day.iso}`;
            if (!existingSet.has(slotKey) && !occupied.has(slotKey)) {
              chosen = candidate;
              rrIdx = (rrIdx + attempt + 1) % roster.length;
              break;
            }
          }
          if (chosen) {
            const slotKey = `${chosen.key}|${day.iso}`;
            toInsert.push({
              curator_key: chosen.key,
              curator_full_name: chosen.profile.curator_full_name,
              work_date: day.iso,
              activity_code: 'ПК',
              hours_count: pkHours,
              group_code: chosen.groupCodes[0] || null,
              work_format: 'Очно',
              topic: 'Чергування у Приймальній комісії ПВ, консультування вступників'
            });
            occupied.add(slotKey);
          }
        }

        if (toInsert.length > 0) {
          const { error: insErr } = await supabase
            .from('curator_schedule')
            .upsert(toInsert, { onConflict: 'curator_key,work_date' });
          if (insErr) throw insErr;
        }

        await logAudit('SCHEDULE_AUTOFILL', selectedMonth, `Автозаповнення графіка за ${selectedMonth}: додано ${toInsert.length} записів`);
        await loadData();
        draw();
      }
    });
  }

  /**
   * Друкований документ 1: «Графік чергувань кураторів у Приймальній комісії ПВ» (A4 landscape)
   */
  function printPkScheduleDocument(roster, meta) {
    const dayHeaders = meta.days.map(d =>
      `<th style="${d.isWeekend ? 'background:#e8e8e8;' : ''}font-size:7.5pt;padding:2px 1px;width:19px;">${d.dayStr}<br><span style="font-weight:400;">${d.dowLabel}</span></th>`
    ).join('');

    const rowsHtml = roster.map((c, idx) => {
      let pkCount = 0;
      const cells = meta.days.map(d => {
        const slot = findSlot(c.key, d.iso);
        const isPk = slot?.activity_code === 'ПК';
        if (isPk) pkCount++;
        return `<td style="text-align:center;font-size:7.5pt;padding:2px 1px;${d.isWeekend ? 'background:#f0f0f0;' : ''}">${isPk ? '<b>ПК</b>' : ''}</td>`;
      }).join('');
      return `
        <tr>
          <td style="text-align:center;">${idx + 1}</td>
          <td style="text-align:left;padding:2px 4px;white-space:nowrap;">${escapeHtml(c.profile.curator_full_name || '—')} (${escapeHtml(c.profile.curator_group || '—')})</td>
          ${cells}
          <td style="text-align:center;"><b>${pkCount}</b></td>
        </tr>`;
    }).join('') || `<tr><td colspan="${meta.days.length + 3}" style="text-align:center;">Куратори відсутні</td></tr>`;

    const html = `<!DOCTYPE html>
<html lang="uk">
<head>
  <meta charset="UTF-8">
  <title>Графік чергувань у ПК ПВ — ${escapeHtml(meta.monthName)} ${meta.year}</title>
  <style>
    @page { size: A4 landscape; margin: 10mm; }
    body { font-family: "Times New Roman", serif; font-size: 9.5pt; color: #000; margin: 0; padding: 0; background: #fff; }
    .page { width: 297mm; margin: 0 auto; padding: 10mm; box-sizing: border-box; }
    @media print { .page { width: auto; padding: 0; margin: 0; } .no-print { display: none !important; } }
    .top-approve { text-align: right; font-size: 9.5pt; margin-bottom: 10px; line-height: 1.35; }
    .header { text-align: center; font-weight: bold; margin-bottom: 6px; line-height: 1.25; }
    h2 { text-align: center; text-transform: uppercase; font-size: 12pt; margin: 6px 0 10px; }
    table { width: 100%; border-collapse: collapse; }
    th, td { border: 1px solid #000; }
    th { background: #f2f2f2; text-align: center; }
  </style>
</head>
<body>
  <div class="page">
    <div class="top-approve">
      <b>ЗАТВЕРДЖУЮ:</b><br>
      Відповідальний секретар приймальної комісії ПВ<br>
      ______________ / Ісіков Я. А. /
    </div>
    <div class="header">
      МІНІСТЕРСТВО ОСВІТИ І НАУКИ УКРАЇНИ<br>
      ДЕРЖАВНИЙ ТОРГОВЕЛЬНО-ЕКОНОМІЧНИЙ УНІВЕРСИТЕТ<br>
      Підготовче відділення «Відкритий шлях до вищої освіти»
    </div>
    <h2>Графік чергувань кураторів у Приймальній комісії ПВ на ${escapeHtml(meta.monthName)} ${meta.year} р.</h2>
    <table>
      <thead>
        <tr>
          <th style="width:24px;">№</th>
          <th style="min-width:170px;">ПІБ куратора (акад. група)</th>
          ${dayHeaders}
          <th style="width:40px;">Змін ПК</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
    <div style="margin-top:10px;font-size:8.5pt;">
      <b>Примітка:</b> ПК — чергування у Приймальній комісії ПВ (консультування вступників, перевірка скан-копій документів). Дата формування: ${escapeHtml(formatDateUA(new Date().toISOString()))}.
    </div>
  </div>
</body>
</html>`;

    openDocExportWindow(
      `Графік чергувань у ПК ПВ (${meta.monthName} ${meta.year})`,
      html,
      `Графік_ПК_${selectedMonth}`
    );
  }

  /**
   * Друкований документ 2: «Зведений табель / Звіт про виконання кураторських годин» (A4 portrait)
   */
  function printSummaryHoursReport(roster, meta) {
    let totalPk = 0;
    let totalKg = 0;
    let totalGr = 0;
    let totalHoursAll = 0;

    const rowsHtml = roster.map((c, idx) => {
      const myRows = scheduleRows.filter(r => r.curator_key === c.key);
      const pkCnt = myRows.filter(r => r.activity_code === 'ПК').length;
      const kgCnt = myRows.filter(r => r.activity_code === 'КГ').length;
      const grCnt = myRows.filter(r => r.activity_code === 'ГР').length;
      const hoursSum = myRows.reduce((acc, r) => acc + (Number(r.hours_count) || 0), 0);
      const topics = [...new Set(myRows.map(r => (r.topic || '').trim()).filter(Boolean))].join('; ') || '—';

      totalPk += pkCnt;
      totalKg += kgCnt;
      totalGr += grCnt;
      totalHoursAll += hoursSum;

      return `
        <tr>
          <td style="text-align:center;">${idx + 1}</td>
          <td><b>${escapeHtml(c.profile.curator_full_name || '—')}</b></td>
          <td>${escapeHtml(c.profile.curator_faculty || '—')}, ${escapeHtml(c.profile.curator_group || '—')}, ${escapeHtml(c.profile.curator_course || '—')}</td>
          <td>${escapeHtml(c.groupCodes.join(', ') || '—')}</td>
          <td style="text-align:center;">${pkCnt}</td>
          <td style="text-align:center;">${kgCnt}</td>
          <td style="text-align:center;">${grCnt}</td>
          <td style="text-align:center;"><b>${hoursSum.toFixed(1)}</b></td>
          <td style="font-size:8.5pt;">${escapeHtml(topics)}</td>
        </tr>`;
    }).join('') || '<tr><td colspan="9" style="text-align:center;">Записи відсутні</td></tr>';

    const html = `<!DOCTYPE html>
<html lang="uk">
<head>
  <meta charset="UTF-8">
  <title>Зведений табель кураторських годин — ${escapeHtml(meta.monthName)} ${meta.year}</title>
  <style>
    @page { size: A4 portrait; margin: 15mm 12mm; }
    body { font-family: "Times New Roman", serif; font-size: 10pt; color: #000; margin: 0; padding: 0; background: #fff; line-height: 1.3; }
    .page { width: 210mm; margin: 0 auto; padding: 15mm 12mm; box-sizing: border-box; }
    @media print { .page { width: auto; padding: 0; margin: 0; } .no-print { display: none !important; } }
    .header { text-align: center; font-weight: bold; margin-bottom: 10px; line-height: 1.3; }
    h2 { text-align: center; text-transform: uppercase; font-size: 12pt; margin: 8px 0 12px; }
    table { width: 100%; border-collapse: collapse; font-size: 9pt; }
    th, td { border: 1px solid #000; padding: 4px 5px; vertical-align: top; }
    th { background: #f2f2f2; text-align: center; }
    tfoot td { font-weight: bold; background: #fafafa; }
    .basis { margin-top: 12px; font-style: italic; font-size: 9.5pt; }
    .signs { margin-top: 28px; display: flex; justify-content: space-between; font-size: 10pt; }
  </style>
</head>
<body>
  <div class="page">
    <div class="header">
      МІНІСТЕРСТВО ОСВІТИ І НАУКИ УКРАЇНИ<br>
      ДЕРЖАВНИЙ ТОРГОВЕЛЬНО-ЕКОНОМІЧНИЙ УНІВЕРСИТЕТ<br>
      Підготовче відділення «Відкритий шлях до вищої освіти»
    </div>
    <h2>Зведений табель / Звіт про виконання кураторських годин за ${escapeHtml(meta.monthName)} ${meta.year} р.</h2>
    <table>
      <thead>
        <tr>
          <th style="width:24px;">№</th>
          <th>ПІБ куратора</th>
          <th>Факультет, акад. група, курс</th>
          <th>Закріплені групи ПВ</th>
          <th>Змін ПК</th>
          <th>Заходів КГ</th>
          <th>Виїздів ГР</th>
          <th>Всього год.</th>
          <th>Перелік тем проведених заходів</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
      <tfoot>
        <tr>
          <td colspan="4" style="text-align:right;">РАЗОМ ЗА МІСЯЦЬ:</td>
          <td style="text-align:center;">${totalPk}</td>
          <td style="text-align:center;">${totalKg}</td>
          <td style="text-align:center;">${totalGr}</td>
          <td style="text-align:center;">${totalHoursAll.toFixed(1)}</td>
          <td></td>
        </tr>
      </tfoot>
    </table>
    <p class="basis">Звіт є підставою для нарахування додаткових балів у рейтингу успішності за громадську, волонтерську та профорієнтаційну діяльність у ДТЕУ.</p>
    <div class="signs">
      <div>Старший куратор ______________ / Ісіков Я. А. /</div>
      <div>Завідувач підготовчого відділення ______________ / ________________ /</div>
    </div>
  </div>
</body>
</html>`;

    openDocExportWindow(
      `Зведений табель годин (${meta.monthName} ${meta.year})`,
      html,
      `Зведений_табель_кураторів_${selectedMonth}`
    );
  }

  function draw() {
    const meta = getMonthMeta(selectedMonth);
    const roster = buildActiveCuratorsRoster();

    const titleEl = document.createElement('h2');
    titleEl.className = 'page-title';
    titleEl.textContent = pageTitle;

    // 1. Верхня панель керування (.sg-toolbar)
    const toolbar = document.createElement('div');
    toolbar.className = 'sg-toolbar';
    toolbar.innerHTML = `
      <div class="sg-filters">
        <label>Місяць та рік:
          <input type="month" id="sched-month" value="${escapeHtml(selectedMonth)}" style="padding:3px 6px;border:1px solid #bdbdbd;background:#fff;">
        </label>
        <label>Тип активності:
          <select id="sched-activity-filter">
            <option value="ALL" ${activityFilter === 'ALL' ? 'selected' : ''}>Усі види робіт</option>
            <option value="ПК" ${activityFilter === 'ПК' ? 'selected' : ''}>ПК — Чергування у Приймальній комісії ПВ</option>
            <option value="КГ" ${activityFilter === 'КГ' ? 'selected' : ''}>КГ — Кураторські години та супровід груп</option>
            <option value="ГР" ${activityFilter === 'ГР' ? 'selected' : ''}>ГР — Організаційно-виховні заходи / гуртожиток</option>
          </select>
        </label>
        <span class="sg-counter">
          Період: <b>${escapeHtml(meta.monthName)} ${meta.year}</b> &nbsp;|&nbsp; Записів у табелі: <b>${scheduleRows.length}</b>
        </span>
      </div>
      <div class="sg-actions">
        <button type="button" class="btn small" id="btn-sched-autofill">МАЙСТЕР АВТОЗАПОВНЕННЯ ГРАФІКА</button>
        <button type="button" class="btn small secondary" id="btn-sched-print-pk">ГРАФІК ЧЕРГУВАНЬ У ПК (А4 LANDSCAPE)</button>
        <button type="button" class="btn small secondary" id="btn-sched-print-report">ЗВЕДЕНИЙ ТАБЕЛЬ / ЗВІТ ГОДИН (А4)</button>
        <button type="button" class="btn small secondary" id="btn-sched-clear-month">ОЧИСТИТИ МІСЯЦЬ</button>
      </div>
    `;

    // 2. Легенда кодів
    const legend = document.createElement('div');
    legend.className = 'sched-legend';
    legend.innerHTML = `
      <span><b>Коди табеля:</b></span>
      <span class="sched-legend-item"><span class="sched-legend-box sched-badge-pk">ПК</span> Чергування у Приймальній комісії (4 год)</span>
      <span class="sched-legend-item"><span class="sched-legend-box sched-badge-kg">КГ</span> Кураторська година (1.5 год)</span>
      <span class="sched-legend-item"><span class="sched-legend-box sched-badge-gr">ГР</span> Гуртожиток / виховні заходи (2 год)</span>
      <span class="sched-legend-item"><span class="sched-legend-box sched-badge-v">В</span> Вихідний / сесія (0 год)</span>
    `;

    // 3. Інтерактивна табельна сітка
    const dayThHtml = meta.days.map(d =>
      `<th class="${d.isWeekend ? 'sched-weekend' : ''}" title="${formatDateUA(d.iso)} (${d.dowLabel})">${d.dayStr}<br><span style="font-weight:400;font-size:10px;">${d.dowLabel}</span></th>`
    ).join('');

    const tbodyHtml = roster.map((c, idx) => {
      const myRows = scheduleRows.filter(r => r.curator_key === c.key);
      const pkCount = myRows.filter(r => r.activity_code === 'ПК').length;
      const kgGrCount = myRows.filter(r => r.activity_code === 'КГ' || r.activity_code === 'ГР').length;
      const totalHours = myRows.reduce((acc, r) => acc + (Number(r.hours_count) || 0), 0);

      const cellsHtml = meta.days.map(d => {
        const slot = findSlot(c.key, d.iso);
        const visibleSlot = slot && (activityFilter === 'ALL' || slot.activity_code === activityFilter) ? slot : null;
        const badgeHtml = visibleSlot
          ? `<span class="${getBadgeClass(visibleSlot.activity_code)}" title="${escapeHtml(`${visibleSlot.activity_code}: ${visibleSlot.hours_count} год${visibleSlot.topic ? ' — ' + visibleSlot.topic : ''}`)}">${escapeHtml(visibleSlot.activity_code)}</span>`
          : '';
        return `<td class="sched-cell ${d.isWeekend ? 'sched-weekend' : ''}" data-cur-key="${escapeHtml(c.key)}" data-date="${escapeHtml(d.iso)}">${badgeHtml}</td>`;
      }).join('');

      return `
        <tr>
          <td>${idx + 1}</td>
          <td class="sched-col-name">
            <b>${escapeHtml(c.profile.curator_full_name || '—')}</b>
            <div style="font-size:10px;color:#616161;">${escapeHtml(c.profile.curator_group || '—')}</div>
          </td>
          <td class="sched-col-groups">${escapeHtml(c.groupCodes.join(', ') || '—')}</td>
          ${cellsHtml}
          <td class="sched-col-sum">${pkCount}</td>
          <td class="sched-col-sum">${kgGrCount}</td>
          <td class="sched-col-sum">${totalHours.toFixed(1)}</td>
        </tr>`;
    }).join('') || `<tr><td colspan="${meta.days.length + 6}" style="text-align:center;padding:14px;">Активні куратори відсутні. Додайте наставників у модулі «Закріплення кураторів груп».</td></tr>`;

    const gridWrap = document.createElement('div');
    gridWrap.className = 'sched-grid-wrap';
    gridWrap.innerHTML = `
      <table class="sched-table">
        <thead>
          <tr>
            <th class="sched-col-num">№</th>
            <th class="sched-col-name">ПІБ куратора (група)</th>
            <th class="sched-col-groups">Закріплені групи ПВ</th>
            ${dayThHtml}
            <th class="sched-col-sum">Змін ПК</th>
            <th class="sched-col-sum">Курат. год. (КГ+ГР)</th>
            <th class="sched-col-sum">Всього год.</th>
          </tr>
        </thead>
        <tbody>${tbodyHtml}</tbody>
      </table>
    `;

    workspace.replaceChildren(titleEl, toolbar, legend, gridWrap);

    // Події панелі керування
    toolbar.querySelector('#sched-month').addEventListener('change', async e => {
      if (!e.target.value) return;
      selectedMonth = e.target.value;
      await loadData();
      draw();
    });

    toolbar.querySelector('#sched-activity-filter').addEventListener('change', e => {
      activityFilter = e.target.value;
      draw();
    });

    toolbar.querySelector('#btn-sched-autofill').addEventListener('click', () => {
      openAutoFillModal(roster, meta);
    });

    toolbar.querySelector('#btn-sched-print-pk').addEventListener('click', () => {
      printPkScheduleDocument(roster, meta);
    });

    toolbar.querySelector('#btn-sched-print-report').addEventListener('click', () => {
      printSummaryHoursReport(roster, meta);
    });

    toolbar.querySelector('#btn-sched-clear-month').addEventListener('click', () => {
      openModal({
        title: `Очистити графік за ${meta.monthName} ${meta.year}`,
        primaryBtnText: 'ОЧИСТИТИ',
        bodyHtml: `<div class="warn-note">Ви дійсно бажаєте видалити всі записи графіка чергувань та кураторських годин за <b>${escapeHtml(meta.monthName)} ${meta.year}</b> (${scheduleRows.length} записів)?</div>`,
        async onPrimaryClick() {
          const { error } = await supabase
            .from('curator_schedule')
            .delete()
            .gte('work_date', meta.firstIso)
            .lte('work_date', meta.lastIso);
          if (error) throw error;
          await logAudit('SCHEDULE_CLEAR_MONTH', selectedMonth, `Очищено всі записи графіка за ${selectedMonth}`);
          await loadData();
          draw();
        }
      });
    });

    // Клік по клітинці дня
    gridWrap.querySelectorAll('.sched-cell').forEach(td => {
      td.addEventListener('click', () => {
        const curKey = td.dataset.curKey;
        const iso = td.dataset.date;
        const entry = roster.find(c => c.key === curKey);
        const dayObj = meta.days.find(d => d.iso === iso);
        if (entry && dayObj) openSlotModal(entry, dayObj);
      });
    });
  }

  await loadData();
  draw();
}

/**
 * Базова заглушка для маршруту #journal (буде деталізовано наступним кроком).
 */
export async function renderJournalModule(workspace) {
  const selectedGroup = sessionStorage.getItem('selected_journal_group') || '— не обрано';
  workspace.innerHTML = `
    <h2 class="page-title">Журнал відвідуваності та успішності</h2>
    <div class="info-note" style="margin:6px 0;">
      Обрана група: <b>${escapeHtml(selectedGroup)}</b>. Модуль журналу перебуває на етапі підключення.
    </div>
  `;
}
