const port = process.env.PORT || 5000;
const express = require("express");
const cors = require("cors");
const app = express()

app.use(cors({
  origin: "http://localhost:5173"}));

app.use(express.json());

require('dotenv').config();

let token = null;
let tokenPromise = null; 

async function getAccessToken() {
  // If we already have a valid token, return it
  if (token && Date.now() < token.expires_at) {
    return token.access_token;
  }

  // If a refresh is already happening, wait for it
  if (tokenPromise) {
    await tokenPromise;
    return token.access_token;
  }

  // Otherwise, refresh the token
  tokenPromise = (async () => {
    console.log('🔄 Refreshing Amadeus token...');
    const response = await fetch(process.env.VITE_oauthUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `grant_type=client_credentials&client_id=${process.env.VITE_clientID}&client_secret=${process.env.VITE_clientSecret}`,
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`OAuth failed: ${response.status} - ${errText}`);
    }

    const data = await response.json();
    token = {
      access_token: data.access_token,
      expires_at: Date.now() + data.expires_in * 1000, // typically 3600 sec
    };
    console.log('✅ Token refreshed successfully');

    tokenPromise = null; // reset promise
  })();

  await tokenPromise;
  return token.access_token;
}

async function getIataCode({city}){
  const accessToken = await getAccessToken()
  try{
      const response = await fetch(`https://test.api.amadeus.com/v1/reference-data/locations/cities?keyword=${encodeURIComponent(city)}`,
                                     {headers: {Authorization: `Bearer ${accessToken}`}}
                                    );
      if(!response.ok){
        const errText = await response.text();
        console.error(`${response.status}: ${errText}`);
        throw new Error(`Amadeus API error: ${response.status}`);
      }
      const data = await response.json()

      const result = data.data.map((loc) => ({
      city: loc.name,
      iata: loc.iataCode,
    }))
      return result;
  }catch(err){
    console.error("Error fetching IATA codes:", err);
    throw new Error(`Couldn't find IATA code for city: ${city}`);
  }
} 
// app.use(async function(req, res, next){
//     try {
//     const oauthResponse = await fetch(process.env.VITE_oauthUrl, {
//       method: "POST",
//       headers: { "Content-Type": "application/x-www-form-urlencoded" },
//       body: `grant_type=client_credentials&client_id=${process.env.VITE_clientID}&client_secret=${process.env.VITE_clientSecret}`,
//     });

//     if (!oauthResponse.ok) throw new Error(`OAuth failed: ${oauthResponse.status}`);

//     token = await oauthResponse.json();}
//     catch(err){
//     console.error("OAuth error:", err);
//     res.status(500).json({ error: "Failed to fetch OAuth token" });}
// })

app.post('/api/flight-search', async(req, res) => {

  const {
          origin,
          destination,
          departureDate,
          returnDate,
          adults,
          children,
          infants,
          travelClass,
          currencyCode,
          nonStop,
          maxPrice,
          max
        } = req.body;
  var iataOrigin;
  var iataDestination;
  if (origin.length > 3){
    console.log('Fetching ORIGIN IATA');
    iataOrigin = await getIataCode({city: origin});
    if (iataOrigin.length < 1){
      iataOrigin = [{iata: origin}];
    }
    console.log('origin city:', iataOrigin)
  }else{
    iataOrigin = [{iata: origin}];
  }
  if (destination.length > 3){
    console.log('Fetching DESTINATION IATA');
    iataDestination = await getIataCode({city: destination});
    if (iataDestination.length < 1){
      iataDestination = [{iata: destination}];
    }
    console.log('Destination city:', iataDestination)

  }else{
    iataDestination = [{iata: destination}];
  }

  try{const params = new URLSearchParams();
    const accesToken = await getAccessToken()

    if (iataOrigin[0].iata) params.append("originLocationCode", iataOrigin[0].iata);
    if (iataDestination[0].iata) params.append("destinationLocationCode", iataDestination[0].iata);
    if (departureDate) params.append("departureDate", departureDate);
    if (returnDate) params.append("returnDate", returnDate);
    if (adults) params.append("adults", adults);
    if (children) params.append("children", children);
    if (infants) params.append("infants", infants);
    if (travelClass) params.append("travelClass", travelClass);
    if (currencyCode) params.append("currencyCode", currencyCode);
    if (nonStop !== undefined) params.append("nonStop", nonStop);
    if (maxPrice) params.append("maxPrice", maxPrice);
    if (max) params.append("max", max);

    const flightsUrl = `https://test.api.amadeus.com/v2/shopping/flight-offers?${params.toString()}`;
    console.log("Flight search URL:", flightsUrl);

    const response = await fetch(flightsUrl, {
      headers: { Authorization: `Bearer ${accesToken}` },
    });

    if (response.status === 401) {
      console.warn('⚠️ Token expired mid-request. Retrying...');
      const newToken = await getAccessToken(); // refresh and retry once
      const retryResponse = await fetch(flightsUrl, {
        headers: { Authorization: `Bearer ${newToken}` },
      });
      const retryData = await retryResponse.json();
      return res.json(retryData);
    }

    if (!response.ok) {
      const errText = await response.text();
      return res.status(response.status).send(`Flight search failed: ${errText}`);
    }

    const data = await response.json();
    res.status(200).json(data);

  } catch (err) {
    console.error("Error in findFlights:", err.message);
    res.status(500).json(err);
  }
} );


app.post('/api/book-flight', async(req, res) => {
  const {bookingInfo} = req.body;
  const flight = bookingInfo[1];
  const travelers = bookingInfo[0];
  const bookUrl = 'https://test.api.amadeus.com/v1/booking/flight-orders';
  const parameters = {
      data: {
        type: "flight-order",
        flightOffers: [flight],
        travelers: [travelers]
      }
    };
  const accesToken = getAccessToken();
    try{
      let response = await fetch(bookUrl, {method: "POST", headers: {Authorization: `Bearer ${accesToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify(parameters) });
      
      if (response.status === 401) {
      console.warn('⚠️ Token expired during booking. Retrying...');
      const newToken = await getAccessToken();
      response = await fetch(bookUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${newToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(parameters),
      });
    }
      
      if (!response.ok){
          const bookingError = await response.text()
          return res.status(response.status).send(`Booking failed: ${bookingError}`);
        } else {
          bookingData = await response.json();
          res.status(200).json(bookingData);
          }
    }catch (err) {
      console.error(`Couldn't book flight: ${err.message}`)
      res.status(500).json(err);
    }
})

app.listen(
  port, () => {console.log(`🚀 Server running on http://localhost:${port}`)
});




