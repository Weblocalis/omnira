    if (worldItems.length === 0) {
      const seenIds = new Set(customItems.map((s) => s.id));
      const cachedOffline = state.worldLastCache
        .map((r) => state.byId.get(r.id) || normalizeStation(r))
        .filter((s) => s && !seenIds.has(s.id) && matchesFilters(s));
      cachedOffline.forEach((s) => seenIds.add(s.id));
      // Keep built-in stations visible while the country directory loads or if it returns no results.
      const builtinFallback = matched.filter((s) => !s.custom && !seenIds.has(s.id));
      return customItems.concat(cachedOffline.sort(compareStations), builtinFallback);
    }