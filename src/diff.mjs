// 按行对比两段文本，返回 [{ t: ' ' | '-' | '+', text, n }]，n 是新文本里的行号（从 1 开始），删除行为插入点
export function diffLines(oldText, newText) {
  const a = oldText.split('\n');
  const b = newText.split('\n');
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let ea = a.length;
  let eb = b.length;
  while (ea > head && eb > head && a[ea - 1] === b[eb - 1]) {
    ea--;
    eb--;
  }
  const ops = [];
  for (let i = 0; i < head; i++) ops.push({ t: ' ', text: b[i], n: i + 1 });

  const A = a.slice(head, ea);
  const B = b.slice(head, eb);
  const n = A.length;
  const m = B.length;
  if (n * m > 4_000_000) {
    // 中间差异太大时不做逐行匹配，整体当作替换
    for (const text of A) ops.push({ t: '-', text, n: head + 1 });
    B.forEach((text, j) => ops.push({ t: '+', text, n: head + j + 1 }));
  } else {
    // 最长公共子序列
    const w = m + 1;
    const L = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        L[i * w + j] = A[i] === B[j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && A[i] === B[j]) {
        ops.push({ t: ' ', text: B[j], n: head + j + 1 });
        i++;
        j++;
      } else if (i < n && (j === m || L[(i + 1) * w + j] >= L[i * w + j + 1])) {
        // 删和加都行的时候先出删除行：改了一行时显示成“旧的在上、新的在下”
        ops.push({ t: '-', text: A[i], n: head + j + 1 });
        i++;
      } else {
        ops.push({ t: '+', text: B[j], n: head + j + 1 });
        j++;
      }
    }
  }

  for (let k = eb; k < b.length; k++) ops.push({ t: ' ', text: b[k], n: k + 1 });
  return ops;
}
