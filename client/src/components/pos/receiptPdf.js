/** Capture the same server-confirmed receipt shown on screen, including Hindi glyphs. */
export async function downloadReceiptPdf(element, orderNumber, paper = 'a4') {
  if (!element) throw new Error('Receipt is not ready.');
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')]);
  const canvas = await html2canvas(element, { backgroundColor: '#ffffff', scale: 2,
    useCORS: true, logging: false });
  if (!canvas.width || !canvas.height) throw new Error('Receipt could not be captured.');
  const thermal = paper === 'thermal';
  const pageWidth = thermal ? 80 : 210;
  const pageHeight = thermal ? 240 : 297;
  const margin = thermal ? 4 : 10;
  const printableWidth = pageWidth - margin * 2;
  const pixelsPerPage = Math.floor((pageHeight - margin * 2) * canvas.width / printableWidth);
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: [pageWidth, pageHeight],
    compress: true });
  for (let top = 0, page = 0; top < canvas.height; top += pixelsPerPage, page += 1) {
    if (page) pdf.addPage([pageWidth, pageHeight]);
    const height = Math.min(pixelsPerPage, canvas.height - top);
    const slice = document.createElement('canvas');
    slice.width = canvas.width; slice.height = height;
    slice.getContext('2d').drawImage(canvas, 0, top, canvas.width, height, 0, 0, canvas.width, height);
    pdf.addImage(slice.toDataURL('image/png'), 'PNG', margin, margin,
      printableWidth, height * printableWidth / canvas.width);
  }
  const safeName = String(orderNumber || 'receipt').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
  pdf.save(`${safeName}.pdf`);
}
