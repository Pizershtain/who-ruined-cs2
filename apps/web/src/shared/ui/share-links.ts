import material from './share-material.js';

export function publicShareLink(origin: string, path: string, section: string, language: string) {
  try {
    const url = new URL(path, origin);
    if (url.origin !== origin || !/^https?:$/.test(url.protocol) || url.username || url.password) return null;
    const args: Record<string, string> = {};
    url.searchParams.forEach((value, key) => { if (url.searchParams.getAll(key).length === 1) args[key] = value; });
    const selected = material.target(decodeURIComponent(url.pathname), url.hash.slice(1) || section, args, language);
    return selected && { href: origin + selected.path + '#' + selected.block, values: selected.values };
  } catch { return null; }
}

export function socialLinks(href: string, text: string) {
  const url = encodeURIComponent(href);
  return {
    VK: 'https://vk.ru/share.php?url=' + url,
    Telegram: 'https://t.me/share/url?url=' + url + '&text=' + encodeURIComponent(text),
  };
}
