// Copies text to the clipboard. The modern clipboard API only works on https
// or localhost, so plain http, such as a test server on a LAN address, falls
// back to the older copy command.
export async function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const helper = document.createElement('textarea');
  helper.value = text;
  helper.setAttribute('readonly', '');
  helper.style.position = 'fixed';
  helper.style.opacity = '0';
  document.body.appendChild(helper);
  helper.select();
  const copied = document.execCommand('copy');
  document.body.removeChild(helper);
  if (!copied) {
    throw new Error('Your browser blocked copying. Select the number and copy it by hand.');
  }
}
