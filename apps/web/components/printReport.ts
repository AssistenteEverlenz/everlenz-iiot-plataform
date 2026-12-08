/*
 * Printing a page with charts.
 *
 * The charts measure their box on screen and keep that size on paper: a chart drawn 1100 px
 * wide came out cut on the right and broken across pages. Before the print dialog opens, the
 * content is laid out at the printable width of an A4 sheet (globals.css, "print-prep"), the
 * charts redraw at that width, and only then the browser prints. A cover says what is going on
 * while the page rearranges underneath.
 */
export function printReport(scope: 'page' | 'detail' = 'page') {
  const body = document.body;
  const classes = ['print-prep', scope === 'detail' ? 'printing-detail' : 'printing-page'];
  body.classList.add(...classes);
  // Recharts follows its box through a ResizeObserver; the resize event wakes the rest.
  globalThis.dispatchEvent(new Event('resize'));
  const done = () => {
    body.classList.remove(...classes);
    globalThis.removeEventListener('afterprint', done);
    globalThis.dispatchEvent(new Event('resize'));
  };
  globalThis.addEventListener('afterprint', done);
  requestAnimationFrame(() =>
    requestAnimationFrame(() =>
      setTimeout(() => {
        globalThis.print();
      }, 600),
    ),
  );
}
