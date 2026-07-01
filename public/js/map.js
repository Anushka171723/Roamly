mapboxgl.accessToken = mapToken;   
const map = new mapboxgl.Map({
  container: 'map', // container ID
  style: 'mapbox://styles/mapbox/streets-v12', // style URL
  center: listing.geometry.coordinates, // starting position [lng, lat]
  zoom: 12 // zoom in to show nearby roads and neighborhoods
});

console.log(listing.geometry.coordinates);

// Create popup with location and category
const popup = new mapboxgl.Popup({ 
  offset: 25, 
  className: 'map-popup-custom',
  closeButton: true,
  closeOnClick: false
})
.setHTML(`
  <div class="map-popup-content">
    <h5 class="map-popup-title">${listing.title}</h5>
    <p class="map-popup-location">${listing.location}, ${listing.country}</p>
    <p class="map-popup-info">Exact location revealed after booking.</p>
  </div>
`);

// Create marker and add to map
const marker = new mapboxgl.Marker({color: "#fe424d"})
  .setLngLat(listing.geometry.coordinates)
  .setPopup(popup)
  .addTo(map);

// Open popup automatically when map loads
marker.togglePopup();