(function () {
  function pickCoverAccent(pixels, channels = 4) {
    const bins = Array(24).fill(0);
    const samples = [];
    let brightness = 0;
    let neutralPixels = 0;
    let vividPixels = 0;
    for (let i = 0; i < pixels.length; i += channels) {
      const r = pixels[i] / 255, g = pixels[i + 1] / 255, b = pixels[i + 2] / 255;
      const high = Math.max(r, g, b), low = Math.min(r, g, b);
      const chroma = high - low, light = (high + low) / 2;
      if (channels === 4 && pixels[i + 3] < 220) continue;
      brightness += light;
      if (chroma < .055) neutralPixels++;
      if (chroma > .25) vividPixels++;
      if (chroma < .045 || light < .13 || light > .93) continue;
      const hue = (((high === r ? (g - b) / chroma : high === g ? 2 + (b - r) / chroma : 4 + (r - g) / chroma) + 6) % 6) * 60;
      const saturation = chroma / (1 - Math.abs(2 * light - 1));
      const weight = Math.sqrt(chroma);
      bins[Math.round(hue / 15) % bins.length] += weight;
      samples.push({ hue, saturation, light, weight });
    }
    const count = pixels.length / channels;
    const averageLight = brightness / count;
    if (!samples.length || (neutralPixels >= count * .78 && vividPixels < count * .08)) {
      if (averageLight >= .68) return '#e3e8ef';
      if (averageLight <= .34) return '#9299a8';
      return '#b9c0cc';
    }

    const strength = bins.map((value, index) => value + .7 * (bins[(index + 23) % 24] + bins[(index + 1) % 24]));
    const center = strength.indexOf(Math.max(...strength)) * 15;
    let total = 0, offset = 0, saturation = 0, lightness = 0;
    for (const sample of samples) {
      const difference = ((sample.hue - center + 540) % 360) - 180;
      if (Math.abs(difference) > 24) continue;
      total += sample.weight;
      offset += difference * sample.weight;
      saturation += sample.saturation * sample.weight;
      lightness += sample.light * sample.weight;
    }
    const hue = (Math.round(center + offset / total) + 360) % 360;
    const redRange = hue >= 338 || hue < 18;
    const amberRange = hue >= 18 && hue <= 72;
    const warmRange = redRange || amberRange;
    const sat = Math.round((warmRange ? 18 : 23) + (warmRange ? 78 : 67) * saturation / total);
    const light = Math.round(redRange
      ? Math.max(47, 29 + 70 * lightness / total)
      : amberRange ? Math.max(51, 34 + 62 * lightness / total) : 44 + 43 * lightness / total);
    return `hsl(${hue} ${sat}% ${light}%)`;
  }

  if (typeof module === 'object' && module.exports) module.exports = pickCoverAccent;
  else window.AeonPickCoverAccent = pickCoverAccent;
})();
