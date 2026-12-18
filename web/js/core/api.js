// 调工作台的接口
const HEADERS = { 'X-Devdesk': '1', 'Content-Type': 'application/json' };

async function request(method, url, { params, body } = {}) {
  const res = await fetch(params ? `${url}?${new URLSearchParams(params)}` : url, { method, headers: HEADERS, body: body && JSON.stringify(body) });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
}

export const get = (url, params) => request('GET', url, { params });
export const post = (url, body, params) => request('POST', url, { body, params });
export const del = (url, params) => request('DELETE', url, { params });

// 项目文件的访问地址。version 传文件的修改时间：文件一变地址就变，浏览器不会拿旧的来用
export const fileUrl = (path, version) => `/f${path.split('/').map(encodeURIComponent).join('/')}${version ? `?v=${Math.round(version)}` : ''}`;
