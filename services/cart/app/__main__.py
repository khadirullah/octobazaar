"""Starts the cart service with `python -m app`, on the port from PORT."""

import os

import uvicorn

if __name__ == "__main__":
    uvicorn.run(
        "app.main:app",
        host="0.0.0.0",
        port=int(os.environ.get("PORT", "8002")),
        # The app writes its own JSON request logs, so turn off uvicorn's access log
        # and keep uvicorn from replacing the JSON log handler.
        access_log=False,
        log_config=None,
        timeout_graceful_shutdown=20,
    )
