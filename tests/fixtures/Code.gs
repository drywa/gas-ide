/**
 * Logs a summary of the active sheet and emails it.
 * @param {string} recipient
 */
function sendSummary(recipient) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();
  const rows = sheet.getDataRange().getValues();
  const total = rows.reduce((sum, row) => sum + Number(row[1]), 0);
  sheet.getRange("C1").setValue(total);
  sheet.autoResizeColumns(1, 3, true); // bug: autoResizeColumns takes (startColumn, numColumns)
  MailApp.sendEmail(recipient, "Summary", formatTotal(total));
  Logger.log(document.title); // bug: no DOM in Apps Script
}

function onOpen() {
  SpreadsheetApp.getUi().createMenu("Tools").addItem("Send summary", "sendSummary").addToUi();
}
