import { EmbedBuilder } from 'discord.js';

function shortenCitySummary(text, maxLength = 1200) {
  if (text.length <= maxLength) return text;
  const shortened = text.slice(0, maxLength - 1);
  const lastSpace = shortened.lastIndexOf(' ');
  return `${shortened.slice(0, lastSpace > 0 ? lastSpace : shortened.length)}…`;
}

export function createCityEmbed(date, city, summary) {
  const details = [
    `🌍 **Country:** ${city.country}`,
    Number.isFinite(city.population)
      ? `👥 **Population:** ${city.population.toLocaleString('en-US')}`
      : '',
    city.admin1 ? `🗺️ **Region:** ${city.admin1}` : '',
    `📍 **Coordinates:** ${city.latitude.toFixed(2)}, ${city.longitude.toFixed(2)}`,
  ].filter(Boolean);
  const embed = new EmbedBuilder()
    .setColor(0x9b59b6)
    .setTitle(`🏙️ City of the Day: ${city.name}`)
    .setURL(summary.url)
    .setDescription([
      summary.description ? `*${summary.description}*` : '',
      shortenCitySummary(summary.extract),
    ].filter(Boolean).join('\n\n'))
    .addFields(
      { name: 'At a glance', value: details.join('\n') },
      {
        name: 'Sources',
        value: `[Wikipedia article](${summary.url}) · [GeoNames (CC BY 4.0)](https://www.geonames.org/) · [Wikipedia license](https://creativecommons.org/licenses/by-sa/4.0/)`,
      }
    )
    .setFooter({
      text: `${date} · Randomly selected worldwide`,
    });

  return embed;
}
