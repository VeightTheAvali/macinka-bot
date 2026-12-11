const CITY_DATASET_SIZE = 31_793;

async function getWikipediaSummary(title) {
  const url = new URL(
    `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`
  );
  const response = await fetch(url, {
    headers: {
      'User-Agent': 'CityOfTheDayDiscordBot/1.0 (https://github.com/VeightTheAvali/macinka-bot)',
    },
    signal: AbortSignal.timeout(10_000),
  });

  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`Wikipedia request for ${title} failed with HTTP ${response.status}.`);
  }

  const summary = await response.json();
  if (
    summary.type === 'disambiguation'
    || typeof summary.extract !== 'string'
    || summary.extract.trim() === ''
  ) {
    return null;
  }

  return {
    description: summary.description,
    extract: summary.extract,
    url: summary.content_urls?.desktop?.page || url.href,
  };
}

export async function getRandomCitySpotlight() {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const url = new URL('https://randomapi.dev/api/cities');
    url.search = new URLSearchParams({
      count: '1',
      offset: String(Math.floor(Math.random() * CITY_DATASET_SIZE)),
    });

    const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) {
      throw new Error(`Random city request failed with HTTP ${response.status}.`);
    }

    const result = await response.json();
    const city = result.data?.[0];
    if (
      !city
      || typeof city.name !== 'string'
      || typeof city.country !== 'string'
      || !Number.isFinite(city.latitude)
      || !Number.isFinite(city.longitude)
    ) {
      throw new Error('Random city API returned incomplete city data.');
    }

    const summary = await getWikipediaSummary(city.name)
      || await getWikipediaSummary(`${city.name}, ${city.country}`);
    if (summary) return { city, summary };

    console.warn(`No Wikipedia summary found for ${city.name}, ${city.country}; choosing another city.`);
  }

  throw new Error('Could not find a random city with a Wikipedia summary after 5 attempts.');
}
