'use strict';

/**
 * Peta mini hasil pencarian angkutan (Leaflet, ubin lewat /admin/angkutan/tile).
 * Data dibaca dari atribut data-map pada #transportMap sehingga tetap bekerja
 * setelah potongan hasil diganti tanpa muat ulang halaman.
 */
(function () {
  var map = null;

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function readData(el) {
    try {
      return JSON.parse(decodeURIComponent(el.getAttribute('data-map') || ''));
    } catch (err) {
      return null;
    }
  }

  function init() {
    var el = document.getElementById('transportMap');
    if (!el || typeof L === 'undefined') return;
    var data = readData(el);
    if (!data || !Array.isArray(data.places) || !data.places.length) return;

    if (map) {
      map.remove();
      map = null;
    }

    map = L.map(el, { scrollWheelZoom: false });
    if (map.attributionControl) map.attributionControl.setPrefix(false);
    L.tileLayer('/admin/angkutan/tile/{z}/{x}/{y}.png', {
      maxZoom: 18,
      attribution: '&copy; kontributor OpenStreetMap (ODbL)'
    }).addTo(map);

    var points = [];
    var origin = data.origin || {};
    if (Number.isFinite(Number(origin.lat)) && Number.isFinite(Number(origin.lng))) {
      L.circleMarker([Number(origin.lat), Number(origin.lng)], {
        radius: 7,
        color: '#1d6ae5',
        fillColor: '#1d6ae5',
        fillOpacity: 1,
        weight: 2
      }).addTo(map).bindPopup('Titik awal pencarian');
      points.push([Number(origin.lat), Number(origin.lng)]);
    }

    data.places.forEach(function (p) {
      var lat = Number(p.lat);
      var lng = Number(p.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      L.circleMarker([lat, lng], {
        radius: 5,
        color: '#0f172a',
        fillColor: '#ffffff',
        fillOpacity: 1,
        weight: 2
      }).addTo(map).bindPopup(
        '<strong>' + escapeHtml(p.name) + '</strong><br>' +
        escapeHtml(p.typeLabel || '') +
        (typeof p.distance === 'number' ? ' · ' + Math.round(p.distance) + ' m' : '')
      );
      points.push([lat, lng]);
    });

    if (points.length === 1) map.setView(points[0], 15);
    else map.fitBounds(points, { padding: [24, 24], maxZoom: 15 });
  }

  window.SylTransportMap = { init: init };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
