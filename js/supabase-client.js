import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';

const SUPABASE_URL = 'https://scsuaposbnveieaxglqs.supabase.co';
const SUPABASE_KEY = 'sb_publishable_paOG6NE-8T9sUHH7G44ZCg_R9DIj2FT';

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

/** Легкий запит до довідника для індикатора в шапці. */
export async function checkConnection() {
  try {
    const { error } = await supabase
      .from('ref_project_categories')
      .select('*')
      .limit(1)
      .abortSignal(AbortSignal.timeout(8000));
    return { online: !error, message: error ? error.message : 'OK' };
  } catch (err) {
    return { online: false, message: err.message };
  }
}

function unwrap({ data, error }) {
  if (error) throw error;
  return data;
}

export async function fetchRows(table, { columns = '*', filters = {}, limit = 100 } = {}) {
  let query = supabase.from(table).select(columns).limit(limit);
  for (const [key, value] of Object.entries(filters)) query = query.eq(key, value);
  return unwrap(await query);
}

export async function insertRow(table, row) {
  return unwrap(await supabase.from(table).insert(row).select().single());
}

export async function updateRow(table, id, patch) {
  return unwrap(await supabase.from(table).update(patch).eq('id', id).select().single());
}

export async function deleteRow(table, id) {
  return unwrap(await supabase.from(table).delete().eq('id', id).select());
}
