import L from 'leaflet';

export function createMap(containerId) {
  const map = L.map(containerId, { zoomControl: true });
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap contributors'
  }).addTo(map);
  map.setView([20.5937, 78.9629], 5);
  return map;
}

export function markerIcon(color, label = '') {
  return L.divIcon({
    className: 'trailmates-marker',
    html: `<div class="marker-pin" style="--marker:${color}"><span>${label.slice(0, 1).toUpperCase()}</span></div><div class="marker-arrow"></div>`,
    iconSize: [42, 52],
    iconAnchor: [21, 52],
    popupAnchor: [0, -48]
  });
}

export function meetingIcon() {
  return L.divIcon({
    className: 'meeting-marker',
    html: '<div class="meeting-pin">◆</div>',
    iconSize: [38, 38],
    iconAnchor: [19, 38],
    popupAnchor: [0, -34]
  });
}
