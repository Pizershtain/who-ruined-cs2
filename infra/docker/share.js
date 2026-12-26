// Runs in the existing Web nginx process. Only issue anonymous GETs to the public gateway.
import fs from 'fs';
import material from '/usr/share/nginx/html/_share/share-material.js';
import preview from '/usr/share/nginx/html/_share/share-preview.js';

async function read(path) {
    const result = await ngx.fetch('http://gateway:8080' + path, { headers: { Accept: 'application/json' } });
    return result.ok ? result.json() : null;
}

async function page(r) {
    try {
        const lang = typeof r.args.hl === 'string' ? r.args.hl : 'en';
        const selected = material.target(r.uri, r.args.share, r.args, lang);
        if (!selected || r.method !== 'GET') return r.internalRedirect('/index.html');
        const items = await Promise.all([read(selected.api),
            selected.history ? read(selected.history).catch(function () { return null; }) : null]);
        if (!items[0]) return r.internalRedirect('/index.html');
        const origin = r.headersIn['X-Forwarded-Proto'] + '://' + r.headersIn['X-Forwarded-Host'];
        const root = '/usr/share/nginx/html/';
        const html = preview.render(fs.readFileSync(root + 'index.html', 'utf8'), origin, selected, lang,
            JSON.parse(fs.readFileSync(root + '_share/catalog.json', 'utf8')), items[0], items[1]);
        r.headersOut['Content-Type'] = 'text/html; charset=utf-8';
        r.headersOut['Cache-Control'] = 'no-store';
        r.return(200, html);
    } catch (error) {
        r.internalRedirect('/index.html');
    }
}

export default { page: page };
