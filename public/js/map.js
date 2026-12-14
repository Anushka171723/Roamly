mapboxgl.accessToken = mapToken;
const map = new mapboxgl.Map({
  container: 'map', // container ID
  style: 'mapbox://styles/mapbox/streets-v12', // style URL
  center: listing.geometry.coordinates, // starting position [lng, lat]
  zoom: 12 // zoom in to show nearby roads and neighborhoods
});

// Build the popup with text nodes so listing data can never inject HTML.
function popupContent() {
  const root = document.createElement('div');
  root.className = 'map-popup-content';
  const title = document.createElement('h5');
  title.className = 'map-popup-title';
  title.textContent = listing.title;
  const where = document.createElement('p');
  where.className = 'map-popup-location';
  where.textContent = `${listing.location}, ${listing.country}`;
  const info = document.createElement('p');
  info.className = 'map-popup-info';
  info.textContent = 'Exact location revealed after booking.';
  root.append(title, where, info);
  return root;
}

const popup = new mapboxgl.Popup({
  offset: 25,
  className: 'map-popup-custom',
  closeButton: true,
  closeOnClick: false
}).setDOMContent(popupContent());

// Create marker and add to map
const marker = new mapboxgl.Marker({color: "#fe424d"})
  .setLngLat(listing.geometry.coordinates)
  .setPopup(popup)
  .addTo(map);

// Open popup automatically when map loads
marker.togglePopup();
