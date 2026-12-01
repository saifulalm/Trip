'use strict';

/**
 * admin-angkutan.js — interaksi halaman "Cari Angkutan Umum".
 *
 * Halaman ini bekerja tanpa JS (form GET biasa). Skrip ini hanya menambah:
 * - tombol "Gunakan lokasi saya" (Geolocation API),
 * - saling mengosongkan antara pilihan destinasi dan koordinat manual,
 * - state sibuk + skeleton saat form dikirim.
 */
(function () {
  const form = document.getElementById('transportForm');
  if (!form) return;

  const dest = document.getElementById('transportDest');
  const latInput = document.getElementById('transportLat');
  const lngInput = document.getElementById('transportLng');
  const submit = document.getElementById('transportSubmit');
  const skeleton = document.getElementById('transportSkeleton');
  const body = document.getElementById('transportResultsBody');
  const geoBtn = document.getElementById('useLocation');
  const geoStatus = document.getElementById('geoStatus');
  const results = document.querySelector('.transport-results');
  const draftKey = 'syt.transport.draft';
  let autoTimer = null;
  let elapsedTimer = null;
  let cancelled = false;

  function setStatus(text) {
    if (geoStatus) geoStatus.textContent = text || '';
  }

  function clearCoords() {
    if (latInput) latInput.value = '';
    if (lngInput) lngInput.value = '';
  }

  /* Destinasi dipilih → koordinat manual dikosongkan supaya server memakai
     titik destinasi. */
  if (dest) {
    dest.addEventListener('change', function () {
      if (dest.value) clearCoords();
      setStatus('');
    });
  }

  [latInput, lngInput].forEach(function (input) {
    if (!input) return;
    input.addEventListener('input', function () {
      if (input.value && dest) dest.value = '';
    });
  });

  /* Simpan ketikan supaya tidak hilang saat halaman dimuat ulang. */
  try {
    const saved = sessionStorage.getItem(draftKey);
    if (saved && (latInput || lngInput)) {
      const draft = JSON.parse(saved);
      if (!latInput.value && !lngInput.value && draft && draft.lat) {
        if (latInput) latInput.value = draft.lat;
        if (lngInput) lngInput.value = draft.lng;
        if (dest) dest.value = '';
      }
    }
  } catch (err) {
    /* sessionStorage bisa diblokir; abaikan. */
  }

  form.addEventListener('input', function () {
    try {
      sessionStorage.setItem(
        draftKey,
        JSON.stringify({ lat: latInput ? latInput.value : '', lng: lngInput ? lngInput.value : '' })
      );
    } catch (err) {
      /* abaikan */
    }
  });

  if (geoBtn) {
    geoBtn.addEventListener('click', function () {
      if (!navigator.geolocation) {
        setStatus('Perangkat ini tidak mendukung lokasi otomatis. Isi koordinat manual.');
        return;
      }
      geoBtn.disabled = true;
      setStatus('Meminta izin lokasi…');
      navigator.geolocation.getCurrentPosition(
        function (pos) {
          geoBtn.disabled = false;
          if (dest) dest.value = '';
          if (latInput) latInput.value = pos.coords.latitude.toFixed(6);
          if (lngInput) lngInput.value = pos.coords.longitude.toFixed(6);
          setStatus(
            'Lokasi terpakai: ' +
              pos.coords.latitude.toFixed(5) +
              ', ' +
              pos.coords.longitude.toFixed(5) +
              '. Tekan “Cari sekarang”.'
          );
          if (submit) submit.focus();
        },
        function (err) {
          geoBtn.disabled = false;
          const pesan =
            err && err.code === 1
              ? 'Izin lokasi ditolak. Isi koordinat manual atau pilih destinasi.'
              : 'Lokasi tidak tersedia sekarang. Isi koordinat manual atau pilih destinasi.';
          setStatus(pesan);
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
      );
    });
  }

  form.addEventListener('submit', function (event) {
    const lat = latInput ? latInput.value.trim() : '';
    const lng = lngInput ? lngInput.value.trim() : '';
    const hasDest = dest && dest.value;

    if (!hasDest && (!lat || !lng)) {
      event.preventDefault();
      setStatus('Pilih destinasi atau isi latitude dan longitude lebih dulu.');
      if (latInput) latInput.focus();
      return;
    }

    if (!hasDest && (isNaN(Number(lat)) || isNaN(Number(lng)))) {
      event.preventDefault();
      setStatus('Koordinat harus berupa angka, mis. -0.4719 dan 130.7515.');
      if (latInput) latInput.focus();
      return;
    }

    event.preventDefault();
    runSearch();
  });

  function setBusy(busy) {
    if (submit) {
      submit.disabled = busy;
      submit.classList.toggle('is-loading', busy);
    }
    const section = document.querySelector('.transport-results');
    if (section) section.classList.toggle('is-search-busy', busy);
    const sk = document.getElementById('transportSkeleton');
    if (sk) sk.hidden = !busy;
    if (!busy) stopElapsed();
  }

  function stopElapsed() {
    if (elapsedTimer) {
      clearInterval(elapsedTimer);
      elapsedTimer = null;
    }
  }

  function showLoading() {
    const section = document.querySelector('.transport-results');
    if (!section) return;
    const title = document.getElementById('transportResultsTitle');
    if (title) title.textContent = 'Hasil pencarian';
    const intro = section.querySelector('.transport-results__intro p');
    if (intro) {
      const started = Date.now();
      const tick = function () {
        const secs = Math.round((Date.now() - started) / 1000);
        intro.textContent = secs >= 3
          ? 'Mencari di OpenStreetMap… ' + secs + ' dtk (server publik bisa antre)'
          : 'Mencari di OpenStreetMap…';
      };
      tick();
      stopElapsed();
      elapsedTimer = setInterval(tick, 1000);
    }
    section.querySelectorAll('.transport-results__stale, .transport-fail, .a-empty, .transport-notice').forEach(function (el) {
      el.setAttribute('aria-hidden', 'true');
    });
  }

  function stopAuto() {
    if (autoTimer) {
      clearInterval(autoTimer);
      autoTimer = null;
    }
  }

  /* Server penuh biasanya pulih sendiri dalam beberapa detik, jadi hasil
     gagal ditawari satu percobaan otomatis yang bisa dibatalkan. */
  function startAutoRetry() {
    const box = document.querySelector('.transport-fail [data-auto]');
    if (!box) return;
    const failCard = box.closest('.transport-fail');
    const total = Math.max(5, Number(failCard && failCard.dataset.retryAfter) || 12);
    const countdown = box.querySelector('[data-countdown]');
    const bar = box.querySelector('[data-bar]');
    let left = total;
    box.hidden = false;
    box.removeAttribute('aria-hidden');
    if (countdown) countdown.textContent = String(left);
    if (bar) bar.style.setProperty('--progress', '1');
    stopAuto();
    autoTimer = setInterval(function () {
      left -= 1;
      if (countdown) countdown.textContent = String(Math.max(0, left));
      if (bar) bar.style.setProperty('--progress', String(Math.max(0, left) / total));
      if (left <= 0) {
        stopAuto();
        runSearch({ auto: true });
      }
    }, 1000);
  }

  function failCardHtml(message, detail) {
    const url = detail && detail.osmUrl;
    return (
      '<div class="transport-fail" role="alert" tabindex="-1">' +
      '<div class="transport-fail__head">' +
      '<span class="transport-fail__icon" aria-hidden="true"><svg viewBox="0 0 22 22"><use href="#i-alert"/></svg></span>' +
      '<div class="transport-fail__heading">' +
      '<p class="transport-fail__eyebrow">Pencarian belum berhasil</p>' +
      '<h4 class="transport-fail__title">Koneksi ke server terputus</h4>' +
      '</div>' +
      '<span class="transport-fail__badge">Jaringan</span>' +
      '</div>' +
      '<p class="transport-fail__msg">' + message + '</p>' +
      '<div class="transport-fail__actions">' +
      '<button type="button" class="btn-a btn-a--primary btn-a--sm" data-retry> Coba lagi sekarang</button>' +
      (url
        ? '<a class="btn-a btn-a--ghost btn-a--sm" href="' + url + '" target="_blank" rel="noopener noreferrer">Buka titik di OSM</a>'
        : '') +
      '</div>' +
      '</div>'
    );
  }

  function runSearch(options) {
    const opts = options || {};
    const params = opts.url
      ? new URLSearchParams(String(opts.url).split('?')[1] || '')
      : new URLSearchParams(new FormData(form));
    const url = '/admin/angkutan/cari?' + params.toString();

    stopAuto();
    showLoading();
    setBusy(true);

    fetch(url, { headers: { 'X-Requested-With': 'fetch' }, credentials: 'same-origin' })
      .then(function (res) {
        return res.text().then(function (html) {
          if (!res.ok && !html.trim()) throw new Error('HTTP ' + res.status);
          return html;
        });
      })
      .then(function (html) {
        const section = document.querySelector('.transport-results');
        if (!section) return;
        section.outerHTML = html;
        setBusy(false);
        if (window.SylTransportMap) window.SylTransportMap.init();
        try {
          history.replaceState(null, '', '/admin/angkutan?' + params.toString());
        } catch (err) {
          /* abaikan */
        }
        const fail = document.querySelector('.transport-fail');
        if (fail) {
          fail.setAttribute('tabindex', '-1');
          fail.focus({ preventScroll: false });
          startAutoRetry();
          return;
        }
        const heading = document.getElementById('transportResultsTitle');
        if (heading) {
          heading.setAttribute('tabindex', '-1');
          heading.focus({ preventScroll: true });
        }
      })
      .catch(function () {
        const section = document.querySelector('.transport-results');
        if (!section) return;
        setBusy(false);
        const body = document.getElementById('transportResultsBody');
        if (body) {
          body.innerHTML = failCardHtml(
            'Permintaan ke server aplikasi gagal sebelum sampai ke layanan peta. Periksa jaringan lalu coba lagi.',
            null
          );
        }
        const fail = document.querySelector('.transport-fail');
        if (fail) {
          fail.setAttribute('tabindex', '-1');
          fail.focus({ preventScroll: false });
        }
      });
  }

  /* Retry dari kartu gagal atau dari banner "hasil tersimpan". */
  document.addEventListener('click', function (event) {
    const retry = event.target.closest('[data-retry]');
    if (retry && retry.closest('.transport-results')) {
      event.preventDefault();
      runSearch({ url: retry.getAttribute('href') || '' });
      return;
    }
    const cancel = event.target.closest('[data-cancel-auto]');
    if (cancel) {
      stopAuto();
      const box = cancel.closest('[data-auto]');
      if (box) {
        box.hidden = true;
        const note = document.createElement('p');
        note.className = 'transport-fail__msg';
        note.textContent = 'Percobaan otomatis dibatalkan. Tekan “Coba lagi sekarang” bila server peta sudah pulih.';
        box.parentNode.insertBefore(note, box);
      }
    }
  });

  /* Kartu gagal yang sudah ada saat halaman dimuat (kirim form tanpa JS
     atau buka tautan langsung) juga mendapat percobaan otomatis. */
  startAutoRetry();
})();
