"""HTTP fetching for the scraper: one shared session, retries, and a minimum
gap between requests so a full-term scrape doesn't hammer Carleton Central."""
import logging
import time

import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

logger = logging.getLogger(__name__)

MIN_INTERVAL = 0.5  # seconds between requests
USER_AGENT = "carleton-tools-scraper (+https://github.com/aidanMiklos/carleton-tools)"

session = requests.Session()
_retries = Retry(total=5, backoff_factor=1, status_forcelist=[429, 500, 502, 503, 504],
                 allowed_methods=None)
session.mount("https://", HTTPAdapter(max_retries=_retries))
session.headers["User-Agent"] = USER_AGENT
_last_request = 0.0


def throttle():
    """Sleep until MIN_INTERVAL has passed since the previous request."""
    global _last_request
    wait = MIN_INTERVAL - (time.monotonic() - _last_request)
    if wait > 0:
        time.sleep(wait)
    _last_request = time.monotonic()


def fetch_page_content(url):
    throttle()
    try:
        response = session.get(url, timeout=20)
        response.raise_for_status()
        return response.text
    except requests.exceptions.RequestException as e:
        logger.error("Failed to fetch %s: %s", url, e)
        return None
