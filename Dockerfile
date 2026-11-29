FROM python:3.12-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg libgl1 libglib2.0-0 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY requirements.txt requirements-vision.txt ./
RUN pip install --no-cache-dir -r requirements.txt -r requirements-vision.txt
COPY app.py local_media_access.py resource_leases.py media_locations.py organization_jobs.py organization_preflight.py organization_service.py media_companions.py companion_bindings.py organization_executor.py organization_moves.py organization_cleanup.py organization_copy_undo.py organization_keep.py organization_archive.py organization_planner.py archive_policy.py data_guard.py library_transport.py runtime_config.py directory_policy.py task_journal.py storage_inventory.py inventory_query.py storage_file_details.py service_control.py full_backup.py restore_safety.py restore_reconciliation.py media_naming.py media_presentation.py library_core.py video_ids.py library_query.py library_governance.py movie_details.py builtin_scraper.py media_libraries.py network_checks.py source_catalog.py people_catalog.py artwork_store.py file_review.py visual_analysis.py sources.json workflow.js management.js disk_manager.js disk_selection.js disk_file_view.js management.css manager_routes.js catalog_tools.js browse.js server_browse.js browse.css velvet.css film_detail.js movie_detail_view.js file_review.js index.html VERSION LICENSE NOTICE ./
COPY scrapers ./scrapers
RUN mkdir -p /var/lib/velvet /media && chown 1000:1000 /var/lib/velvet
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 VELVET_SERVER=1 VELVET_DATA=/var/lib/velvet/runtime VELVET_MEDIA_ROOT=/media
USER 1000:1000
EXPOSE 8765
CMD ["python", "app.py", "--no-browser"]
