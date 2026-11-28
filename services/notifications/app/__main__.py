"""Starts the service: python -m app"""

import uvicorn

from app.config import Settings
from app.logging_setup import setup_logging
from app.main import create_app


def main() -> None:
    settings = Settings.from_env()
    setup_logging(settings.log_level)

    # log_config=None keeps uvicorn's own messages in the JSON format set up above.
    # Requests are logged by the app, so uvicorn's access log is off.
    uvicorn.run(
        create_app(settings),
        host="0.0.0.0",
        port=settings.port,
        log_config=None,
        access_log=False,
        timeout_graceful_shutdown=20,
    )


if __name__ == "__main__":
    main()
