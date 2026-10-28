// UGC moderation: canonical account-deletion text (design §8.5).
//
// The single source for the in-app Delete account screen. The public web page
// (delete-account-page.md / .html) copies these lines verbatim, and both match
// the server's AccountDeletionService table, so the screen, the page and the
// backend cannot tell the user different stories. Do not write deletion text
// inline in a screen — change it here and on the web page together.

export interface BilingualLine { hi: string; en: string }

export const DELETED_ITEMS: readonly BilingualLine[] = [
  {
    hi: 'Aapki profile: naam, phone number, email, company aur business details, aur MPIN. Profile photo account se hata di jaati hai.',
    en: 'Your profile: name, phone number, email, company and business details, and your MPIN. Your profile photo is unlinked from the account.',
  },
  {
    hi: 'Location history, meeting logs, aur aapki site visits ke GPS points.',
    en: 'Your location history, meeting logs, and the GPS points of site visits you did.',
  },
  {
    hi: 'Notifications, block list, AI Assist chats aur drafts, CRM pipeline, aur AI dwara capture kiye gaye aapke posts.',
    en: 'Your notifications, block list, AI Assist chats and drafts, CRM pipeline, and the posts AI captured from you.',
  },
  {
    hi: 'Groups mein bheji photos, files, property cards aur requirement cards.',
    en: 'Photos, files, property cards and requirement cards you posted in groups.',
  },
  {
    hi: 'Har group ki membership, aur aapka company group.',
    en: 'Your membership of every group, and your company group.',
  },
  {
    hi: 'Aapke projects app se hata diye jaate hain (unpublished, kisi ko nahi dikhte), unke share links band ho jaate hain, aur marketplace listings close ho jaati hain.',
    en: 'Your projects are taken off the app (unpublished, hidden from everyone), their share links stop working, and your marketplace listings are closed.',
  },
];

export const KEPT_ITEMS: readonly BilingualLine[] = [
  {
    hi: 'Groups aur 1:1 chats mein bheje text messages "Deleted user" naam se dikhte rahenge, taaki doosron ki baatcheet adhoori na ho. 1:1 chats mein bheji photos/files saamne wale ko dikhti rahengi.',
    en: 'Text messages you sent in groups and 1:1 chats stay, shown as "Deleted user", so other people\'s conversations stay intact. Photos and files you sent in 1:1 chats stay visible to the other person.',
  },
  {
    hi: 'Project announcement cards aur group notices (jaise "X ne group join kiya") rahenge; cards se aapka naam hata diya jaata hai.',
    en: 'Project announcement cards and group notices (like "X joined the group") stay; your name is removed from the cards.',
  },
  {
    hi: 'Project records aur unki photos hamare storage mein, sabse chhupa kar, audit ke liye rakhi jaati hain. Inhe mitwane ke liye support ko likhein.',
    en: 'Your project records and their photos stay in our storage, hidden from everyone, for audit. Ask support to erase them.',
  },
  {
    hi: 'Profile photo ki file storage mein reh sakti hai, lekin woh kisi account se judi nahi rehti.',
    en: 'Your profile photo file may remain in storage, but it is no longer linked to any account.',
  },
  {
    hi: 'Deal rooms, commission aur marketplace records (accounting ke liye).',
    en: 'Deal rooms, commission and marketplace records (for accounting).',
  },
  {
    hi: 'Team ke liye aapke handle kiye leads aapke captain ya lead banane wale ko chale jaate hain; site-visit records bina GPS ke rehte hain.',
    en: 'Leads you handled for your team move to your captain or the lead\'s creator; site-visit records stay without GPS.',
  },
  {
    hi: 'Aapki ki hui ya aapke baare mein ki gayi reports (abuse rokne ke liye), aur anonymous visitor statistics.',
    en: 'Reports made by you or about you (to prevent abuse), and anonymous visitor statistics.',
  },
];

export const TIMELINE_ITEMS: readonly BilingualLine[] = [
  {
    hi: 'Confirm karte hi aap sign out ho jaate hain aur profile anonymize ho jaati hai.',
    en: 'You are signed out and your profile is anonymized as soon as you confirm.',
  },
  {
    hi: 'Wahi phone number turant naya account bana sakta hai.',
    en: 'The same phone number can register a new account straight away.',
  },
  {
    hi: 'Baaki cleanup apne aap 30 din ke andar poora hota hai.',
    en: 'Remaining cleanup finishes automatically within 30 days.',
  },
];
