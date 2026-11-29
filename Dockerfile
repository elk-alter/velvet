FROM python:3.12-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg libgl1 libglib2.0-0 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY requirements.txt requirements-vision.txt ./
RUN pip install --no-cache-dir -r requirements.txt -r requirements-vision.txt
COPY app.py service_control.py full_backup.py VERSION LICENSE NOTICE ./
COPY velvet/ ./velvet/
COPY web/ ./web/
RUN mkdir -p /var/lib/velvet /media && chown 1000:1000 /var/lib/velvet
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 VELVET_SERVER=1 VELVET_DATA=/var/lib/velvet/runtime VELVET_MEDIA_ROOT=/media
USER 1000:1000
EXPOSE 8765
CMD ["python", "app.py", "--no-browser"]
