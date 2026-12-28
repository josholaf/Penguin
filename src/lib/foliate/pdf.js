// Penguin stub: foliate-js's experimental PDF adapter is not vendored.
// Penguin routes PDF files to Mozilla's official viewer instead.
export const makePDF = async () => {
  throw new Error('PDF rendering inside foliate-js is disabled in Penguin (use the PDF viewer).')
}
