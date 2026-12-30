type OwnerNoticeMode = 'preview' | 'administration' | 'cash';
const noticeId = 'pos-owner-mode-notice';
function setOwnerNotice(mode: OwnerNoticeMode, purchases = false) {
  const baseTitle = document.title.replace(/^(Owner preview|Owner administration) · /, '');
  document.title = (mode === 'preview' ? 'Owner preview' : 'Owner administration') + ' · ' + baseTitle;
  const notice = document.getElementById(noticeId) ?? document.createElement('aside');
  notice.id = noticeId;
  notice.textContent =
    mode === 'cash'
      ? 'Owner administration · Cash billing enabled'
      : mode === 'administration'
      ? 'Owner administration · Commercial billing disabled'
      : purchases
      ? 'Owner preview · Direct purchases enabled · Billing disabled'
      : 'Owner preview · Read only · No billing or posting';
  notice.setAttribute('role', 'status');
  notice.style.cssText =
    'position:fixed;bottom:0;right:0;pointer-events:none;z-index:99999;background:#653700;color:white;font:12px system-ui;padding:2px 6px';
  if (!notice.isConnected) document.body.append(notice);
}
export function showOwnerPreview(purchases = false) {
  setOwnerNotice('preview', purchases);
}
export function showVerifiedOwnerAdministration(cashEnabled = false) {
  setOwnerNotice(cashEnabled ? 'cash' : 'administration');
}
