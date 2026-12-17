const base = '/api/v1/';

async function send(path, body, signal, accept = 'application/json') {
  let response;
  try {
    response = await fetch(base + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: accept },
      body: JSON.stringify(body),
      signal
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error('Нет связи с сервером. Проверьте подключение и попробуйте ещё раз.');
  }
  const type = response.headers.get('content-type')?.split(';')[0];
  if (response.ok && type === accept) return response;
  const data = type === 'application/json' ? await response.json() : null;
  const detail = typeof data?.detail === 'string' ? data.detail : data?.explanation;
  throw new Error(detail || 'Не удалось обработать заявку. Проверьте текст и повторите попытку.');
}

export async function calculate(route, text, signal, sessionId) {
  const response = await send(route, { text, session_id: sessionId }, signal);
  return response.json();
}

export async function downloadCsv(route, text, signal, offerId) {
  const response = await send(route + '/export.csv', { text, offer_id: offerId }, signal, 'text/csv');
  const blob = await response.blob();
  if (signal.aborted) return;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'snabozavr-' + route + '.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
