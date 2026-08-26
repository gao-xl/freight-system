export const PRINT_WINDOW_BLOCKED_MESSAGE = '浏览器阻止了打印窗口，请允许弹窗后重试';

// 先同步打开空白窗口以避免被浏览器拦截，再通过 Axios 拉取带鉴权头的 PDF。
// 不能直接 window.open('/api/print/...')：该导航请求不会携带 localStorage 中的 Bearer token。
export async function openPrintDocument(loadPdf) {
  const printWindow = window.open('', '_blank');
  if (!printWindow) throw new Error(PRINT_WINDOW_BLOCKED_MESSAGE);

  // 空白页不应能反向控制来源页面。
  printWindow.opener = null;

  try {
    const response = await loadPdf();
    const blob = response?.data;
    if (!(blob instanceof Blob)) throw new Error('打印文件生成失败');

    const objectUrl = URL.createObjectURL(blob);
    printWindow.location.href = objectUrl;
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
  } catch (error) {
    printWindow.close();
    throw error;
  }
}
