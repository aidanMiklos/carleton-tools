from urllib.parse import urljoin
from bs4 import BeautifulSoup
from .fetcher import fetch_page_content, session as shared_session, throttle
import requests
import logging
from datetime import datetime
from typing import List, Tuple, Optional, Dict
from .helper_parser import (
    get_prerequisite, get_section_type as helper_get_section_type, get_associated_sections,
    get_meeting_date_list, get_term_duration_str, get_formatted_term_dates,
    get_lab_week_schedule
)
import re
import json # Added for pretty-printing dicts in logs

logger = logging.getLogger(__name__)

def get_available_categories(semester_page_soup: BeautifulSoup) -> List[Dict[str, str]]:
    """Get all available categories from the semester page BeautifulSoup object."""
    category_options = semester_page_soup.select("#subj_id option")
    categories = []
    for option in category_options:
        if option.get("value"): 
            categories.append({
                "code": option["value"],
                "name": option.text.strip()
            })
    logger.debug(f"Found {len(categories)} categories from semester page.\n-----------------------\n\n")
    return categories

def select_semester(semester: str, year: str) -> Optional[Tuple[BeautifulSoup, str, requests.Session]]:
    url = 'https://central.carleton.ca/prod/bwysched.p_select_term?wsea_code=EXT'
    session = shared_session
    content = fetch_page_content(url)
    if not content:
        logger.error("No semesters found, fetch_page_content returned None for initial term selection page.")
        return None

    soup = BeautifulSoup(content, 'html.parser')
    term_options = soup.find_all("option")
    terms = {option.get("value"): option.text.strip() for option in term_options if option.get("value")}

    session_id_input = soup.find("input", {"name": "session_id"})
    if not session_id_input or not session_id_input.get("value"):
        logger.error("Could not find session_id on the semester selection page.")
        return None
    session_id = session_id_input["value"]

    for term_val, term_name_text in terms.items():
        if semester in term_name_text and year in term_name_text:
            payload = {
                "wsea_code": "EXT",
                "session_id": session_id,
                "term_code": term_val
            }
            headers = {
                'Content-Type': 'application/x-www-form-urlencoded',
                'Referer': url,
            }
            try:
                throttle()
                select_response = session.post("https://central.carleton.ca/prod/bwysched.p_search_fields", data=payload, headers=headers, timeout=15)
                select_response.raise_for_status() # Raise HTTPError for bad responses (4XX or 5XX)
                logger.debug(f"Successfully posted to select semester: {term_name_text}")
                new_page_soup = BeautifulSoup(select_response.text, 'html.parser')
                return new_page_soup, term_val, session
            except requests.exceptions.RequestException as e:
                logger.error(f"Failed to select semester {term_name_text}. RequestException: {e}")
                return None
    logger.warning(f"Semester '{semester} {year}' not found in options: {list(terms.values())}")
    return None

def select_category(semester_page_soup: BeautifulSoup, category_code_to_select: str, term_code: str, session: requests.Session) -> Optional[BeautifulSoup]:
    session_id_input = semester_page_soup.find("input", {"name": "session_id"})
    if not session_id_input or not session_id_input.get("value"):
        logger.error("Could not find session_id on the category selection page (passed semester page soup).")
        return None
    session_id = session_id_input["value"]

    headers = {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Referer': "https://central.carleton.ca/prod/bwysched.p_search_fields",
    }
    
    # Construct payload as a list of tuples to preserve order and allow duplicate keys,
    # matching the structure implied by the user's working example.
    payload_data = [
        ("wsea_code", "EXT"),
        ("term_code", term_code),
        ("session_id", session_id),
        ("ws_numb", ""),
        ("sel_aud", "dummy"),
        ("sel_subj", "dummy"),   # First instance, as per user example structure
        ("sel_camp", "dummy"),
        ("sel_sess", "dummy"),   # First instance
        ("sel_attr", "dummy"),
        ("sel_levl", "dummy"),   # First instance
        ("sel_schd", "dummy"),   # First instance
        ("sel_insm", "dummy"),
        ("sel_link", "dummy"),
        ("sel_wait", "dummy"),
        ("sel_day", "dummy"),    # First instance of sel_day
        ("sel_begin_hh", "dummy"),# First instance
        ("sel_begin_mi", "dummy"),# First instance
        ("sel_begin_am_pm", "dummy"),# First instance
        ("sel_end_hh", "dummy"),  # First instance
        ("sel_end_mi", "dummy"),  # First instance
        ("sel_end_am_pm", "dummy"),# First instance
        ("sel_instruct", "dummy"),# First instance
        ("sel_special", "dummy"), # First instance
        ("sel_resd", "dummy"),
        ("sel_breadth", "dummy"),

        # Second block of values, which may override or be specific selections
        ("sel_levl", ""),  # Overrides previous sel_levl
        ("sel_subj", category_code_to_select), # Actual category, overrides previous sel_subj
        ("sel_number", ""),
        ("sel_crn", ""),
        ("sel_special", "N"), # Overrides previous sel_special
        ("sel_sess", ""),     # Overrides previous sel_sess
        ("sel_schd", ""),     # Overrides previous sel_schd
        ("sel_instruct", ""), # Overrides previous sel_instruct
        ("sel_begin_hh", "0"),# Overrides previous
        ("sel_begin_mi", "0"),# Overrides previous
        ("sel_begin_am_pm", "a"),# Overrides previous
        ("sel_end_hh", "0"),  # Overrides previous
        ("sel_end_mi", "0"),  # Overrides previous
        ("sel_end_am_pm", "a"),# Overrides previous
        # Individual day selections, following the initial "dummy" for sel_day
        ("sel_day", "m"),
        ("sel_day", "t"),
        ("sel_day", "w"),
        ("sel_day", "r"),
        ("sel_day", "f"),
        ("sel_day", "s"),
        ("sel_day", "u"),
        ("block_button", "")
    ]
    
    try:
        throttle()
        select_response = session.post("https://central.carleton.ca/prod/bwysched.p_course_search", data=payload_data, headers=headers, timeout=15)
        select_response.raise_for_status()
        logger.debug(f"\nSuccessfully selected category with code: {category_code_to_select} for term {term_code} \n")
        new_page_soup = BeautifulSoup(select_response.text, 'html.parser')
        return new_page_soup
    except requests.exceptions.RequestException as e:
        logger.error(f"Failed to select category {category_code_to_select}. RequestException: {e}")
        if hasattr(e, 'response') and e.response is not None:
            logger.error(f"Response status: {e.response.status_code}. Response text: {e.response.text[:500]}")
        return None

def parse_dated_courses(category_page_soup: BeautifulSoup, category_name: str, term_code_for_logging: str):
    all_specific_courses_data_to_upload: List[Dict] = [] # List of dicts ready for uploader
    
    # --- Improved Main Course Table Identification ---
    main_course_table = None
    all_tables = category_page_soup.find_all("table")

    if not all_tables:
        logger.error(f"No tables found on the category page for '{category_name}'. Cannot parse courses.")
        return []

    candidate_tables = []
    # Expected header texts (can be partial, case-insensitive)
    expected_headers_keywords = ["crn", "subject", "section", "title", "status", "credits"] 

    for table_idx, table in enumerate(all_tables):
        header_row_candidates = table.find_all("tr", limit=3) # Check first 3 rows for headers
        found_headers_count = 0
        header_text_combined = ""

        for hr_candidate in header_row_candidates:
            # Combine text from th and td elements in the potential header row
            header_cells = hr_candidate.find_all(['th', 'td'])
            current_row_text = " ".join([cell.get_text(strip=True).lower() for cell in header_cells])
            header_text_combined += " " + current_row_text
        
        header_text_combined = header_text_combined.strip()

        for keyword in expected_headers_keywords:
            if keyword in header_text_combined:
                found_headers_count += 1
        
        # Heuristic: if a table contains a good portion of expected header keywords, consider it
        # The threshold (e.g., > 3) can be adjusted.
        # Also consider tables that have a reasonable number of columns in their first data row.
        # This check helps to distinguish from very narrow layout tables.
        first_data_row = table.find("tr", {"bgcolor": True}) # Common pattern for data rows
        if not first_data_row: # Fallback if no bgcolor
            if len(header_row_candidates) < len(table.find_all("tr")):
                 # Get the row after the last potential header row if possible
                data_row_check_start_index = len(header_row_candidates)
                all_rows_in_table = table.find_all("tr")
                if data_row_check_start_index < len(all_rows_in_table):
                    first_data_row = all_rows_in_table[data_row_check_start_index]


        num_cols_in_first_data_row = 0
        if first_data_row:
            num_cols_in_first_data_row = len(first_data_row.find_all("td"))

        # Adjust this heuristic: prioritize tables with more header keywords and a decent number of columns
        # A table with many header keywords is a strong candidate.
        # A table with fewer keywords but many columns (e.g. >=8) might also be the one.
        if found_headers_count >= 3 or (found_headers_count >=2 and num_cols_in_first_data_row >= 8):
             # Store the table and a score (e.g., number of header keywords + number of columns/2)
            score = found_headers_count * 2 + num_cols_in_first_data_row 
            candidate_tables.append({"table": table, "score": score, "num_rows": len(table.find_all("tr"))})
            # logger.debug(f"Table {table_idx} considered: headers_found={found_headers_count}, cols={num_cols_in_first_data_row}, score={score}, total_rows={len(table.find_all('tr'))}")

    if not candidate_tables:
        logger.error(f"No suitable main course table found for category '{category_name}' based on header content analysis. Searched {len(all_tables)} table(s).")
        return []
    
    # Select the best candidate table: highest score, then most rows as tie-breaker
    candidate_tables.sort(key=lambda x: (x["score"], x["num_rows"]), reverse=True)
    main_course_table = candidate_tables[0]["table"]
    # logger.info(f"Selected main course table for '{category_name}' with score {candidate_tables[0]['score']} and {candidate_tables[0]['num_rows']} rows.")
    
    course_rows = main_course_table.find_all("tr")
    if not course_rows or len(course_rows) < 1: # Even a single header row might be useful context, actual data check later
        logger.warning(f"Identified course table for '{category_name}' seems to contain no rows. Table HTML: {main_course_table.prettify()[:500]}")
        return []

    processed_crns_for_category = set()
    
    # Helper to convert time like "10:05 am" to "HH:MM"
    def format_time_from_table(time_val_with_ampm: str) -> str:
        time_val_with_ampm = time_val_with_ampm.lower().strip()
        if not time_val_with_ampm or "tba" in time_val_with_ampm: return ""
        
        match = re.match(r"(\d{1,2}):(\d{2})\s*(am|pm)?", time_val_with_ampm)
        if not match:
            return "" # Cannot parse
        
        h, m_str, am_pm = match.groups()
        h = int(h)
        m = int(m_str)

        if am_pm: # if am/pm is present
            if am_pm == "pm" and h != 12:
                h += 12
            elif am_pm == "am" and h == 12: # 12 am is 00 hours
                h = 0
        return f"{h:02d}:{m:02d}"

    # Iterate with an index to manage lookaheads for detail rows
    row_idx = 0
    while row_idx < len(course_rows):
        row = course_rows[row_idx]
        if row.find("table"):
            # Layout row wrapping the nested listing table: its descendant cells
            # belong to real rows that come later. Parsing it would mark the
            # first section's CRN as processed and drop that section.
            row_idx += 1
            continue
        cells = row.find_all("td")
        
        # --- Heuristic to identify a primary course data row ---
        # A primary row typically has many cells with direct course info.
        # Detail rows (like "Also Register In" or "Meeting Times") often have fewer cells or use colspan.
        # We are looking for rows with at least, say, 8-10 cells, which is typical for the main data.
        # The CRN finding logic below will be the ultimate confirmation.
        
        is_likely_primary_data_row = len(cells) >= 10 # Adjust this threshold based on observed HTML

        if not is_likely_primary_data_row:
            # logger.debug(f"Skipping row {row_idx} in '{category_name}' as it's not a likely primary data row (cells: {len(cells)}). Content: {row.get_text(strip=True, separator=' ')[ :100]}")
            row_idx += 1
            continue

        try:
            crn = ""
            detail_page_link_path = None
            
            crn_found_in_row = False
            for crn_cell_idx_candidate in [1, 2, 0]: # CRN could be in col 0, 1 or 2 (Status, CRN or Subj, CRN)
                if len(cells) > crn_cell_idx_candidate:
                    cell_content = cells[crn_cell_idx_candidate].get_text(strip=True)
                    anchor = cells[crn_cell_idx_candidate].find("a", href=re.compile(r"bwysched\.p_display_course\?"))
                    
                    # Check if anchor text or cell content is a CRN
                    crn_candidate_text = anchor.get_text(strip=True) if anchor else cell_content

                    if crn_candidate_text.isdigit() and len(crn_candidate_text) == 5:
                        crn = crn_candidate_text
                        if anchor: # If CRN was in an anchor, that's our detail link
                           detail_page_link_path = anchor.get('href')
                        else: # CRN found as text, look for detail link across other cells in this row
                            for link_cell in cells:
                                anchor_elsewhere = link_cell.find("a", href=re.compile(r"bwysched\.p_display_course\?.*?crn=" + re.escape(crn)))
                                if anchor_elsewhere:
                                    detail_page_link_path = anchor_elsewhere.get('href')
                                    break
                        crn_found_in_row = True
                        break # CRN found in this candidate cell

            if not crn_found_in_row:
                # logger.debug(f"Skipping row {row_idx} in '{category_name}', CRN not reliably found. Cells: {[c.text.strip()[:20] for c in cells[:5]]}")
                row_idx += 1
                continue
            
            if crn in processed_crns_for_category:
                # logger.debug(f"CRN {crn} already processed for '{category_name}', skipping duplicate row.")
                row_idx += 1
                continue
            processed_crns_for_category.add(crn)

            # --- Estimate column indices based on typical Carleton structure ---
            # Header might be: Select, Status, CRN, Subj, Crse, Sec, Cmp, Cred, Title, Days, Time, Cap, Act, Rem, WL Cap, WL Rem, Instructor, Date, Location, ARI...
            # Given the HTML structure, we can assume:
            # If CRN is in cell 1 (Status, CRN, ...):
            #   Subj = 2, Crse = 3, Sec = 4, Cred = 6, Title = 7, Days = 8, Time = 9, Instructor = 13, Date = 14
            # If CRN is in cell 2 (Select, CRN, Subj ...) from provided HTML example
            #   This means the Status col might be optional or at index 0.
            # Let's adapt based on where CRN was found, assuming a relatively fixed order *after* CRN.
            # The example HTML for BIOL has: Select (0), Status (1), CRN (2), Subject (3), Section (4), Title (5), Credits (6), Schedule Type (7), Restricts (8), Prereqs (9), Instructor (10)
            # And then *subsequent rows* for Meeting Date/Time, Also Register In, Section Info.

            # Let's use the BIOL HTML structure as a primary guide for cell indexing IF `len(cells)` matches typical main rows
            # Select (idx 0), Status (idx 1), CRN (idx 2), Subject (idx 3), Section (idx 4), Title (idx 5), Credits (idx 6), Schedule Type (idx 7), ... Instructor (idx 10)
            # We'll extract what we can from this primary row, and then look for other details in subsequent rows.

            idx_subj = 3
            idx_crse_num_part_of_subj = 3 # Subject cell might contain "BIOL 1104"
            idx_sec = 4
            idx_title = 5
            idx_cred_from_row = 6
            # idx_days = N/A in this primary row type
            # idx_time = N/A in this primary row type
            idx_instructor = 10
            # idx_date_range = N/A in this primary row type

            subject_code_from_row = ""
            course_number_from_row = ""
            
            subj_crse_text_raw = cells[idx_subj].get_text(strip=True) if len(cells) > idx_subj else ""
            # Try to clean unexpected characters, though strip() should handle most whitespace.
            subj_crse_text_cleaned = "".join(filter(lambda x: x.isalnum() or x.isspace(), subj_crse_text_raw)).strip()

            # Regex: 4 uppercase letters (subject), optional whitespace, then a digit followed by 2 or 3 alphanumerics (course number)
            # This also captures course numbers like 101, 1001, 1P91.
            # It also adds an optional letter suffix to the course number e.g. 3302W (if W is part of course number itself)
            subj_match = re.match(r"^([A-Z]{4})\s*(\d[A-Z0-9]{1,3}[A-Z]?)$", subj_crse_text_cleaned)
            
            if subj_match:
                subject_code_from_row = subj_match.group(1)
                course_number_from_row = subj_match.group(2)
                # logger.debug(f"CRN {crn}: Regex success. Subj='{subject_code_from_row}', Crse='{course_number_from_row}' from '{subj_crse_text_cleaned}'")
            else:
                # Fallback: If regex fails, assume subj is 4 letters and course number is in the same cell or next.
                # This is less robust and might lead to the warning if structures vary wildly.
                # logger.warning(f"CRN {crn}: Regex failed for '{subj_crse_text_raw}' (cleaned: '{subj_crse_text_cleaned}'). Attempting fallback.")
                if len(subj_crse_text_cleaned) >= 4 and subj_crse_text_cleaned[:4].isalpha():
                    subject_code_from_row = subj_crse_text_cleaned[:4]
                    potential_course_num_part = subj_crse_text_cleaned[4:].strip()
                    if potential_course_num_part and potential_course_num_part[0].isdigit() and potential_course_num_part.isalnum():
                        course_number_from_row = potential_course_num_part
                    # If course number wasn't in the same cell or wasn't valid after subject:
                    elif len(cells) > idx_subj + 1:
                         next_cell_text = cells[idx_subj + 1].get_text(strip=True)
                         if next_cell_text and next_cell_text[0].isdigit() and next_cell_text.isalnum():
                             course_number_from_row = next_cell_text
                             # If we take course num from next cell, section_id needs to shift
                             idx_sec = idx_subj + 2 # Shift section index
                         else: # Course num not found robustly
                            course_number_from_row = "" # Ensure it's empty to trigger warning if needed
                else: # Cannot even get a 4-letter subject
                    subject_code_from_row = subj_crse_text_cleaned # Keep original for logging
                    course_number_from_row = ""


            section_id_from_row = cells[idx_sec].get_text(strip=True) if len(cells) > idx_sec else ""
            
            # Validation should now be more accurate.
            # Course number can be just digits, or mix like 1P91, 2F50 etc.
            # Subject code must be 4 letters.
            is_valid_subject = subject_code_from_row.isalpha() and len(subject_code_from_row) == 4
            is_valid_course_num = course_number_from_row and course_number_from_row[0].isdigit() and course_number_from_row.isalnum()

            if not (is_valid_subject and is_valid_course_num):
                logger.warning(f"Potentially misaligned data or format for CRN {crn} in '{category_name}' primary row. RawSubjCell: '{subj_crse_text_raw}', ParsedSubj: '{subject_code_from_row}', ParsedCrse: '{course_number_from_row}', SectionCell: '{section_id_from_row}'. Cells: {[c.text.strip()[:30] for c in cells[:6]]}. Skipping.")
                row_idx += 1
                continue
            base_course_code_from_row = f"{subject_code_from_row} {course_number_from_row}"

            title_from_row = cells[idx_title].get_text(strip=True) if len(cells) > idx_title else "Title N/A"
            credit_value_detail = cells[idx_cred_from_row].get_text(strip=True) if len(cells) > idx_cred_from_row else "0.0"
            instructor_from_row_raw = cells[idx_instructor].get_text(strip=True) if len(cells) > idx_instructor else "TBA"
            instructor_from_row = instructor_from_row_raw.split("(Primary)")[0].strip()
            if not instructor_from_row or instructor_from_row.isspace() : instructor_from_row = "TBA"

            # Initialize details that will be searched in subsequent rows or detail page
            days_str = ""
            time_str_raw = ""
            term_date_str_from_row = ""
            also_register_list_from_row = []
            section_info_detail = "" # From subsequent row or detail page

            # --- Look ahead for detail rows (Meeting Date/Time, Also Register In, Section Info) ---
            # These typically span fewer cells (often using colspan) and follow the primary data row.
            # We might look ahead up to 3-4 rows.
            
            lookahead_idx = row_idx + 1
            details_rows_processed_count = 0

            while lookahead_idx < len(course_rows) and details_rows_processed_count < 4: # Check next few rows
                next_row = course_rows[lookahead_idx]
                next_cells = next_row.find_all("td")
                
                if len(next_cells) >= 10: # This looks like another primary data row, stop lookahead
                    break

                detail_row_text = ""
                if len(next_cells) > 1 :
                    detail_row_text = next_cells[1].get_text(separator=" ", strip=True)
                elif len(next_cells) == 1:
                    detail_row_text = next_cells[0].get_text(separator=" ", strip=True)
                else:
                    lookahead_idx += 1
                    details_rows_processed_count += 1
                    continue
                
                # Normalize whitespace in detail_row_text before any processing
                original_detail_row_text_for_log = detail_row_text[:250] # Log before normalization for comparison
                detail_row_text = re.sub(r'\s+', ' ', detail_row_text).strip()
                normalized_detail_row_text_for_log = detail_row_text[:250]

                logger.debug(f"CRN {crn}: Analyzing lookahead row {lookahead_idx} (cells: {len(next_cells)}). Original Text: '{original_detail_row_text_for_log}'. Normalized Text: '{normalized_detail_row_text_for_log}'")
                logger.debug(f"CRN {crn}: repr(detail_row_text) for lookahead row {lookahead_idx}: {repr(detail_row_text)}")

                # 1. Check for Meeting Date/Time (from main table subsequent rows)
                term_date_str_from_row_candidate = ""
                days_str_candidate = ""
                time_str_raw_candidate = ""
                found_all_meeting_keywords = False

                # Check for presence of all keywords case-insensitively
                if "meeting date:" in detail_row_text.lower() and \
                   "days:" in detail_row_text.lower() and \
                   "time:" in detail_row_text.lower():
                    found_all_meeting_keywords = True

                if found_all_meeting_keywords:
                    # Extract date range
                    # Simplified regex: capture between "Meeting Date:" and "Days:"
                    date_match = re.search(r"Meeting\s*Date\s*:\s*(.*?)\s*Days\s*:", detail_row_text, re.IGNORECASE | re.DOTALL)
                    if date_match:
                        raw_date_capture = date_match.group(1).strip()
                        logger.debug(f"CRN {crn}: date_match raw_date_capture: '{raw_date_capture}'")
                        date_part = raw_date_capture # No sub calls needed if this regex is specific enough
                        
                        contains_to = " to " in date_part
                        logger.debug(f"CRN {crn}: Check ' to ' in final date_part ('{date_part}'): {contains_to}")
                        if contains_to:
                            term_date_str_from_row_candidate = date_part
                        else:
                            logger.warning(f"CRN {crn}: Final date_part '{date_part}' does not contain ' to '. Not setting term_date_str_from_row_candidate.")
                    else: # date_match is None
                        logger.warning(f"CRN {crn}: date_match was None for Meeting Date extraction (using simplified regex targeting text before 'Days:'). Text: {detail_row_text[:150]}")

                    # Extract days
                    days_match = re.search(r"Days\s*:\s*(.*?)(?:Time\s*:|$)", detail_row_text, re.IGNORECASE | re.DOTALL)
                    if days_match:
                        days_part = days_match.group(1).strip()
                        # Remove "Time:" if accidentally captured
                        days_part = re.sub(r"Time\s*:.*", "", days_part, flags=re.IGNORECASE | re.DOTALL).strip()
                        days_str_candidate = days_part

                    # Extract time
                    time_match = re.search(r"Time\s*:\s*(.*)", detail_row_text, re.IGNORECASE | re.DOTALL)
                    if time_match:
                        time_str_raw_candidate = time_match.group(1).strip()
                    
                    # Check if we got all three parts successfully with this new method
                    if term_date_str_from_row_candidate and days_str_candidate and time_str_raw_candidate:
                        if term_date_str_from_row_candidate and " to " in term_date_str_from_row_candidate: # Check again, as it might have been cleared
                            term_date_str_from_row = term_date_str_from_row_candidate
                        if days_str_candidate:
                            days_str = days_str_candidate
                        if time_str_raw_candidate:
                            time_str_raw = time_str_raw_candidate
                        logger.debug(f"CRN {crn}: Extracted Meeting Info (Multi-Regex) from LOOKAHEAD row {lookahead_idx}: Dates='{term_date_str_from_row}', Days='{days_str}', Time='{time_str_raw}'")
                    else:
                        logger.warning(f"CRN {crn}: Multi-Regex extracted parts: D='{term_date_str_from_row_candidate}', Dy='{days_str_candidate}', T='{time_str_raw_candidate}'. Some missing. Row Text: {detail_row_text[:150]}")
                else:
                    logger.debug(f"CRN {crn}: Not all meeting keywords (Meeting Date:, Days:, Time:) found in LOOKAHEAD row {lookahead_idx}. Text: {detail_row_text[:150]}")
                
                # 2. Check for "Also Register In"
                ari_keyword_match = re.search(r"Also Register in[:\s]*", detail_row_text, re.IGNORECASE)
                if ari_keyword_match:
                    start_pos = ari_keyword_match.end()
                    relevant_text_part = detail_row_text[start_pos:].strip()
                    cleaned_text_part = re.sub(r"\s*of this course\.?$", "", relevant_text_part, flags=re.IGNORECASE).strip()
                    
                    if cleaned_text_part:
                        # logger.debug(f"CRN {crn}: Text for ARI parsing: '{cleaned_text_part}'")
                        parsed_associations = get_associated_sections(cleaned_text_part) # from helper_parser
                        if parsed_associations:
                            also_register_list_from_row = parsed_associations
                            logger.debug(f"CRN {crn}: Extracted Also Register In: {parsed_associations}")
                        # else:
                            # logger.debug(f"CRN {crn}: ARI helper returned no associations for: '{cleaned_text_part}'")
                    # else:
                        # logger.debug(f"CRN {crn}: ARI relevant text part was empty after keyword.")
                # else:
                    # logger.debug(f"CRN {crn}: No ARI keyword match in: {detail_row_text[:100]}")
                
                # 3. Check for "Section Information"
                si_keyword_match = re.search(r"Section Information[:\s]*", detail_row_text, re.IGNORECASE)
                if si_keyword_match:
                    # The actual info might be after a link or "Section Type -"
                    # This regex tries to capture text after "Section Type -" or if not present, after "Section Information:"
                    actual_info_match = re.search(r"(?:Section Type\s*[-:]\s*|Section Information[:\s]*)(.*)", detail_row_text, re.IGNORECASE)
                    if actual_info_match:
                        section_info_detail_candidate = actual_info_match.group(1).strip()
                        # Remove potential leading links/HTML if any more elegantly, for now simple strip
                        # A more robust way would be to parse this cell's HTML content if complex
                        soup_for_si = BeautifulSoup(next_cells[1].encode_contents(), 'html.parser') if len(next_cells) > 1 else BeautifulSoup(next_cells[0].encode_contents(), 'html.parser')
                        section_info_detail = soup_for_si.get_text(separator=" ", strip=True)
                        # Further refine section_info_detail by trying to strip the "Section Information:" and "Section Type:" part if it was re-captured by get_text
                        section_info_detail = re.sub(r"Section Information[:\s]*", "", section_info_detail, flags=re.IGNORECASE).strip()
                        section_info_detail = re.sub(r"Section Type\s*[-:]\s*", "", section_info_detail, flags=re.IGNORECASE).strip()
                        # logger.debug(f"CRN {crn}: Found Section Info in subsequent row: '{section_info_detail[:100]}...'")

                lookahead_idx += 1
                details_rows_processed_count += 1
            
            # Advance main row_idx by the number of detail rows we processed + 1 (for the current primary row)
            row_idx = lookahead_idx # Next iteration will start after these detail rows

            # --- Formatting data extracted from rows ---
            meeting_dates_from_row_formatted = []
            if days_str and days_str.lower() != 'tba' and time_str_raw and 'tba' not in time_str_raw.lower():
                time_parts_split = time_str_raw.split(" - ")
                if len(time_parts_split) == 2:
                    start_time_simple = format_time_from_table(time_parts_split[0])
                    end_time_simple = format_time_from_table(time_parts_split[1])
                    if start_time_simple and end_time_simple:
                        expanded_days = []
                        # Handles single char days "MWF" or multi-char "TuTh" if they appear spaced or together
                        # Regex to find sequences of uppercase letters or specific day codes
                        day_codes_found = re.findall(r"(M|Tu|W|Th|F|Sa|Su|T(?!h)|R|S|U)", days_str, re.IGNORECASE) # R for Thursday, S for Sat, U for Sun
                        
                        # Map to full day names
                        day_map_simple = {"M": "Mon", "TU": "Tue", "W": "Wed", "TH": "Thu", "F": "Fri", "SA": "Sat", "SU": "Sun",
                                          "T": "Tue", "R": "Thu", "S":"Sat", "U":"Sun"} # T might be Tuesday, R for Thursday (common in some uni systems)
                        
                        for day_code_raw in day_codes_found:
                            day_code_normalized = day_code_raw.upper()
                            if day_code_normalized == "T" and "Th" in days_str.upper(): # Distinguish T from Th if Th present
                                 # If 'Th' is present, this 'T' must be Tuesday if it's not part of 'Th'
                                 # This needs care if days_str is like "TTh" - findall might give T, T, h
                                 # For now, assume simple codes are distinct in `day_codes_found`
                                pass # Covered by 'T' mapping to Tue, unless 'Th' is explicitly handled better

                            day_full = day_map_simple.get(day_code_normalized)
                            if not day_full and day_code_normalized == "TH": day_full = "Thu" # explicit Th check

                            if day_full and day_full not in [md['DayOfWeek'] for md in meeting_dates_from_row_formatted]: # Avoid duplicates if regex is too greedy
                                meeting_dates_from_row_formatted.append({
                                    "DayOfWeek": day_full, "StartTime": start_time_simple, "EndTime": end_time_simple
                                })
                            elif not day_full:
                                logger.warning(f"Unknown day code '{day_code_raw}' for CRN {crn} in days_str '{days_str}' (from main table lookahead)")
            
            term_duration_from_row = get_term_duration_str(term_date_str_from_row) # helper_parser
            start_date_from_row, end_date_from_row = get_formatted_term_dates(term_date_str_from_row) # helper_parser
            
            # --- Fetch and integrate details from the p_display_course page ---
            course_description_detail = ""
            # section_info_detail already potentially populated from subsequent rows
            long_title_detail = title_from_row 
            prereqs_detail = ""
            # Status detail will be primarily set from detail page now, or main row as fallback.
            # Initialize meeting_dates_from_row_formatted here, to be populated by detail page table or main table's subsequent rows
            meeting_dates_from_row_formatted = []
            # instructor_from_row already parsed from main table, might be overwritten by detail page.
            # term_date_str_from_row, days_str, time_str_raw initialized earlier, might be overwritten.

            status_detail = "Unknown" 
            if len(cells) > 1: # Fallback status from main table row
                status_from_main_row_cell = cells[1].get_text(strip=True)
                if status_from_main_row_cell and status_from_main_row_cell.lower() not in ["select", crn]: 
                    status_detail = status_from_main_row_cell
            
            parsed_section_type_detail = helper_get_section_type(section_info_detail) if section_info_detail else "In person"

            if detail_page_link_path:
                full_detail_url = f"https://central.carleton.ca/prod/{detail_page_link_path.lstrip('/')}"
                detail_page_content = fetch_page_content(full_detail_url)
                if detail_page_content:
                    detail_soup = BeautifulSoup(detail_page_content, 'html.parser')
                    
                    lt_elem = detail_soup.find("td", string="Long Title:")
                    if lt_elem and lt_elem.find_next("td"): long_title_detail = lt_elem.find_next("td").text.strip()
                    
                    cd_elem = detail_soup.find("td", string="Course Description:")
                    if cd_elem and cd_elem.find_next("td"): 
                        course_description_detail = cd_elem.find_next("td").text.strip()
                        prereqs_detail = get_prerequisite(course_description_detail)
                        if prereqs_detail:
                            logger.debug(f"CRN {crn}: Extracted Prerequisites from detail page: {prereqs_detail}")

                    si_elem = detail_soup.find("td", string="Section Information:")
                    if si_elem and si_elem.find_next("td"):
                        detail_page_si = si_elem.find_next("td").text.strip()
                        if detail_page_si and (not section_info_detail or len(detail_page_si) > len(section_info_detail)):
                            section_info_detail = detail_page_si
                    
                    if section_info_detail:
                        parsed_section_type_detail = helper_get_section_type(section_info_detail)

                    cv_elem = detail_soup.find("td", string="Course Credit Value:")
                    if cv_elem and cv_elem.find_next("td"):
                        cv_text_detail = cv_elem.find_next("td").text.strip()
                        if cv_text_detail: credit_value_detail = cv_text_detail

                    # --- Refined Status Extraction from Detail Page ---
                    status_from_detail_page_specific = ""
                    status_u_elem = detail_soup.find("u", string="Status:")
                    if status_u_elem and status_u_elem.parent and status_u_elem.parent.parent and status_u_elem.parent.parent.find_next_sibling("td"):
                        status_from_detail_page_specific = status_u_elem.parent.parent.find_next_sibling("td").text.strip()
                    
                    if status_from_detail_page_specific:
                        status_detail = status_from_detail_page_specific
                        logger.debug(f"CRN {crn}: Status from detail page (u-tag): '{status_detail}'")
                    else: # Fallback to existing broader search for status on detail page
                        stat_label_detail = detail_soup.find(lambda tag: tag.name == "td" and "Status:" in tag.get_text(strip=True) and tag.find_next_sibling("td"))
                        if stat_label_detail:
                            status_candidate = stat_label_detail.find_next_sibling("td").get_text(strip=True)
                            if status_candidate: status_detail = status_candidate
                        else:
                            stat_anchor_label = detail_soup.find("a", string=lambda t: t and "Status:" in t)
                            if stat_anchor_label:
                                parent_td = stat_anchor_label.find_parent("td")
                                if parent_td and parent_td.find_next_sibling("td"):
                                    status_candidate = parent_td.find_next_sibling("td").text.strip()
                                    if status_candidate: status_detail = status_candidate
                        if status_detail != "Unknown" and (not status_from_main_row_cell or status_detail != status_from_main_row_cell): # Log if detail page status differs or was found when main was not
                             logger.debug(f"CRN {crn}: Status from detail page (general search): '{status_detail}'")


                    # --- Meeting Times, Instructor, Term Dates from Detail Page Table ---
                    all_detail_tables = detail_soup.find_all("table")
                    meeting_table = None
                    if len(all_detail_tables) > 1: # Typically the second table
                        # Check if it looks like a meeting table by headers (more robustly)
                        # Example headers: "Type", "Time", "Days", "Where", "Date Range", "Schedule Type", "Instructors"
                        potential_meeting_table = all_detail_tables[1]
                        header_texts = [th.get_text(strip=True).lower() for th in potential_meeting_table.find_all("th")]
                        if any(h in ["time", "days", "where", "date range", "instructors"] for h in header_texts):
                             meeting_table = potential_meeting_table
                             logger.debug(f"CRN {crn}: Found potential meeting table on detail page (table 1). Headers: {header_texts}")
                        elif len(all_detail_tables) > 0 and not header_texts : # if the second table had no th, check the first table (some course pages have only one table for meeting info)
                            potential_meeting_table = all_detail_tables[0]
                            header_texts = [th.get_text(strip=True).lower() for th in potential_meeting_table.find_all("th")]
                            if any(h in ["time", "days", "where", "date range", "instructors"] for h in header_texts):
                                meeting_table = potential_meeting_table
                                logger.debug(f"CRN {crn}: Found potential meeting table on detail page (table 0). Headers: {header_texts}")


                    if meeting_table:
                        meeting_table_rows = meeting_table.find_all("tr")
                        if len(meeting_table_rows) > 1: # Has at least one header and one data row
                            # Extract Term Date String from the "Date Range" column of the first data row
                            # Assuming "Date Range" is the 5th column (index 4) if headers are Type,Time,Days,Where,Date Range,Schedule Type,Instructors
                            # Or more reliably, find the cell in the first data row under "Date Range" header.
                            # For simplicity, reference parser takes td[0] from meeting_date_rows[1] -> this implies Date Range is first visible data point.
                            
                            first_data_row_cells = meeting_table_rows[1].find_all("td")
                            if first_data_row_cells:
                                # Attempt to get term_date_str from the cell corresponding to "Date Range"
                                # If headers are present and "Date Range" is found:
                                date_range_idx = -1
                                if header_texts:
                                    try: date_range_idx = header_texts.index("date range")
                                    except ValueError: pass
                                
                                if date_range_idx != -1 and len(first_data_row_cells) > date_range_idx:
                                    term_date_str_detail = first_data_row_cells[date_range_idx].get_text(strip=True)
                                    logger.debug(f"CRN {crn}: Found term_date_str '{term_date_str_detail}' from detail page meeting table (idx {date_range_idx}).")
                                elif len(first_data_row_cells) > 0 : # Fallback: assume first cell if specific index not found or no headers
                                    term_date_str_detail = first_data_row_cells[0].get_text(strip=True)
                                    logger.debug(f"CRN {crn}: Using first cell for term_date_str '{term_date_str_detail}' from detail page meeting table.")
                                else:
                                    term_date_str_detail = ""

                                if " to " in term_date_str_detail: # Check if it's a valid date range string
                                    term_date_str_from_row = term_date_str_detail # Overwrite main table's attempt
                                    term_duration_from_row = get_term_duration_str(term_date_str_from_row)
                                    start_date_from_row, end_date_from_row = get_formatted_term_dates(term_date_str_from_row)
                                    logger.debug(f"CRN {crn}: Updated term dates from detail page: Duration='{term_duration_from_row}', Start='{start_date_from_row}', End='{end_date_from_row}'")

                                # Parse all meeting dates from this table
                                # The get_meeting_date_list helper expects rows where cells[1] is days and cells[2] is times
                                # We need to adapt how we pass rows or how get_meeting_date_list finds its columns.
                                # The reference's get_meeting_date_list takes rows starting from the first data row.
                                # td_list = row.find_all("td") -> days_str = td_list[1].text.strip(), time_str = td_list[2].text.strip()
                                # This assumes Days is col 1 and Time is col 2 *within the data part of the table*.
                                # Let's find Time and Days column indices from headers if possible
                                time_idx, days_idx = -1, -1
                                if header_texts:
                                    try: time_idx = header_texts.index("time")
                                    except ValueError: pass
                                    try: days_idx = header_texts.index("days")
                                    except ValueError: pass
                                
                                detail_page_meeting_dates = []
                                for mrow_idx, mrow in enumerate(meeting_table_rows[1:]): # Skip header
                                    mcells = mrow.find_all("td")
                                    if not mcells: continue

                                    days_val_detail, time_val_detail = "", ""
                                    if time_idx != -1 and len(mcells) > time_idx: time_val_detail = mcells[time_idx].get_text(strip=True)
                                    if days_idx != -1 and len(mcells) > days_idx: days_val_detail = mcells[days_idx].get_text(strip=True)

                                    # If indices not found, fallback to reference's assumption (Time=col[1] of data, Days=col[2] of data - mapping to actual columns)
                                    # Reference get_meeting_date_list: days = cells[1], times = cells[2]
                                    # This means td_list[1] is Days, td_list[2] is Time
                                    if not time_val_detail and len(mcells) > 2: time_val_detail = mcells[2].get_text(strip=True) # Trying index 2 for Time
                                    if not days_val_detail and len(mcells) > 1: days_val_detail = mcells[1].get_text(strip=True) # Trying index 1 for Days
                                    

                                    if days_val_detail and days_val_detail.lower() != 'tba' and time_val_detail and 'tba' not in time_val_detail.lower():
                                        time_parts = time_val_detail.split(" - ")
                                        if len(time_parts) == 2:
                                            start_time = format_time_from_table(time_parts[0]) # Use our HH:MM formatter
                                            end_time = format_time_from_table(time_parts[1])   # Use our HH:MM formatter
                                            if start_time and end_time:
                                                # Day parsing from reference's get_meeting_date_list: day_list = days_val_detail.split(" ")
                                                # Our current day parsing (re.findall for M, Tu, W, Th, F, Sa, Su...) is more robust.
                                                current_days_found = re.findall(r"(M|Tu|W|Th|F|Sa|Su|T(?!h)|R|S|U)", days_val_detail, re.IGNORECASE)
                                                day_map_simple = {"M": "Mon", "TU": "Tue", "W": "Wed", "TH": "Thu", "F": "Fri", "SA": "Sat", "SU": "Sun", "T": "Tue", "R": "Thu", "S":"Sat", "U":"Sun"}
                                                
                                                for day_code_raw in current_days_found:
                                                    day_code_normalized = day_code_raw.upper()
                                                    day_full = day_map_simple.get(day_code_normalized)
                                                    if not day_full and day_code_normalized == "TH": day_full = "Thu"
                                                    
                                                    if day_full and day_full not in [md['DayOfWeek'] for md in detail_page_meeting_dates]:
                                                        detail_page_meeting_dates.append({"DayOfWeek": day_full, "StartTime": start_time, "EndTime": end_time})
                                                    elif not day_full:
                                                         logger.warning(f"CRN {crn}: Unknown day code '{day_code_raw}' from detail page meeting table days_val '{days_val_detail}'")
                                if detail_page_meeting_dates:
                                    meeting_dates_from_row_formatted = detail_page_meeting_dates # Overwrite
                                    logger.debug(f"CRN {crn}: Updated meeting_dates from detail page table: {meeting_dates_from_row_formatted}")
                                else:
                                    logger.debug(f"CRN {crn}: No meeting dates extracted from detail page table. Headers: {header_texts}, TimeIdx: {time_idx}, DaysIdx: {days_idx}")


                                # Extract Instructor from detail page meeting table (last cell of first data row, as per reference)
                                instructor_idx = -1
                                if header_texts:
                                    try: instructor_idx = header_texts.index("instructors")
                                    except ValueError: pass
                                
                                if instructor_idx != -1 and len(first_data_row_cells) > instructor_idx:
                                    instructor_detail_raw = first_data_row_cells[instructor_idx].get_text(strip=True)
                                elif len(first_data_row_cells) > 0: # Fallback: last cell
                                     instructor_detail_raw = first_data_row_cells[-1].get_text(strip=True)
                                else:
                                    instructor_detail_raw = ""
                                
                                if instructor_detail_raw and instructor_detail_raw.lower() != "tba":
                                    instructor_from_row = instructor_detail_raw.split("(Primary)")[0].strip()
                                    if not instructor_from_row or instructor_from_row.isspace(): instructor_from_row = "TBA"
                                    logger.debug(f"CRN {crn}: Updated instructor from detail page meeting table: '{instructor_from_row}'")
                        else:
                            logger.debug(f"CRN {crn}: Meeting table on detail page found, but no data rows (or only header).")
                    else:
                        logger.debug(f"CRN {crn}: No meeting table found on detail page or it's not the expected one. Number of tables: {len(all_detail_tables)}")
                        # If no meeting table found on detail page, the earlier attempt from main table subsequent rows remains.
                        # And we need to re-format days/times from that if they were found.
                        if not meeting_dates_from_row_formatted and days_str and days_str.lower() != 'tba' and time_str_raw and 'tba' not in time_str_raw.lower():
                            logger.debug(f"CRN {crn}: Formatting meeting times from main table lookahead data as detail page parse failed or yielded no meetings. Days_str: '{days_str}', Time_str_raw: '{time_str_raw}'")
                            time_parts_split = time_str_raw.split(" - ")
                            if len(time_parts_split) == 2:
                                start_time_simple = format_time_from_table(time_parts_split[0])
                                end_time_simple = format_time_from_table(time_parts_split[1])
                                logger.debug(f"CRN {crn}: Fallback: start_time_simple='{start_time_simple}', end_time_simple='{end_time_simple}'")

                                if start_time_simple and end_time_simple:
                                    # Improved day parsing: split by space, then map known day strings
                                    potential_day_strings = days_str.split() # Split by space, e.g., "Tue Thu" -> ["Tue", "Thu"]
                                    logger.debug(f"CRN {crn}: Fallback: potential_day_strings={potential_day_strings} from days_str='{days_str}'")
                                    day_map_full = {
                                        "M": "Mon", "MON": "Mon",
                                        "TU": "Tue", "TUES": "Tue", "T": "Tue", "TUE": "Tue",
                                        "W": "Wed", "WED": "Wed",
                                        "TH": "Thu", "THUR": "Thu", "THU": "Thu", "R": "Thu",
                                        "F": "Fri", "FRI": "Fri",
                                        "SA": "Sat", "SAT": "Sat", "S": "Sat",
                                        "SU": "Sun", "SUN": "Sun", "U": "Sun"
                                    }
                                    
                                    for day_code_raw in potential_day_strings:
                                        day_code_normalized = day_code_raw.upper().strip(",.;") # Normalize and remove trailing punctuation
                                        day_full = day_map_full.get(day_code_normalized)
                                        logger.debug(f"CRN {crn}: Fallback loop: day_code_raw='{day_code_raw}', normalized='{day_code_normalized}', day_full='{day_full}'")

                                        if day_full and day_full not in [md['DayOfWeek'] for md in meeting_dates_from_row_formatted]:
                                            logger.debug(f"CRN {crn}: Fallback: Appending to meeting_dates: Day='{day_full}', Start='{start_time_simple}', End='{end_time_simple}'")
                                            meeting_dates_from_row_formatted.append({
                                                "DayOfWeek": day_full, "StartTime": start_time_simple, "EndTime": end_time_simple
                                            })
                                        elif not day_full:
                                            logger.warning(f"Unknown day code '{day_code_raw}' (normalized: '{day_code_normalized}') for CRN {crn} in days_str '{days_str}' (from main table lookahead)")
                                else:
                                    logger.warning(f"CRN {crn}: Fallback: Could not parse start/end times from '{time_str_raw}'.")
                            else:
                                logger.warning(f"CRN {crn}: Fallback: time_str_raw '{time_str_raw}' did not split into 2 parts.")


            # --- Fallback Formatting for meeting dates if not populated by detail page ---
            # This block for formatting days_str/time_str_raw (from main table lookahead)
            # should only run if meeting_dates_from_row_formatted is still empty.
            # THIS IS THE SECOND OCCURRENCE OF THE FALLBACK LOGIC
            if not meeting_dates_from_row_formatted and days_str and days_str.lower() != 'tba' and time_str_raw and 'tba' not in time_str_raw.lower():
                logger.debug(f"CRN {crn}: Formatting meeting times from main table lookahead data as detail page parse failed or yielded no meetings. Days_str: '{days_str}', Time_str_raw: '{time_str_raw}'")
                time_parts_split = time_str_raw.split(" - ")
                if len(time_parts_split) == 2:
                    start_time_simple = format_time_from_table(time_parts_split[0])
                    end_time_simple = format_time_from_table(time_parts_split[1])
                    logger.debug(f"CRN {crn}: Fallback: start_time_simple='{start_time_simple}', end_time_simple='{end_time_simple}'")

                    if start_time_simple and end_time_simple:
                        # Improved day parsing: split by space, then map known day strings
                        potential_day_strings = days_str.split() # Split by space, e.g., "Tue Thu" -> ["Tue", "Thu"]
                        logger.debug(f"CRN {crn}: Fallback: potential_day_strings={potential_day_strings} from days_str='{days_str}'")
                        day_map_full = {
                            "M": "Mon", "MON": "Mon",
                            "TU": "Tue", "TUES": "Tue", "T": "Tue", "TUE": "Tue",
                            "W": "Wed", "WED": "Wed",
                            "TH": "Thu", "THUR": "Thu", "THU": "Thu", "R": "Thu",
                            "F": "Fri", "FRI": "Fri",
                            "SA": "Sat", "SAT": "Sat", "S": "Sat",
                            "SU": "Sun", "SUN": "Sun", "U": "Sun"
                        }
                        
                        for day_code_raw in potential_day_strings:
                            day_code_normalized = day_code_raw.upper().strip(",.;") # Normalize and remove trailing punctuation
                            day_full = day_map_full.get(day_code_normalized)
                            logger.debug(f"CRN {crn}: Fallback loop: day_code_raw='{day_code_raw}', normalized='{day_code_normalized}', day_full='{day_full}'")

                            if day_full and day_full not in [md['DayOfWeek'] for md in meeting_dates_from_row_formatted]:
                                logger.debug(f"CRN {crn}: Fallback: Appending to meeting_dates: Day='{day_full}', Start='{start_time_simple}', End='{end_time_simple}'")
                                meeting_dates_from_row_formatted.append({
                                    "DayOfWeek": day_full, "StartTime": start_time_simple, "EndTime": end_time_simple
                                })
                            elif not day_full:
                                logger.warning(f"Unknown day code '{day_code_raw}' (normalized: '{day_code_normalized}') for CRN {crn} in days_str '{days_str}' (from main table lookahead)")
                    else:
                        logger.warning(f"CRN {crn}: Fallback: Could not parse start/end times from '{time_str_raw}'.")
                else:
                    logger.warning(f"CRN {crn}: Fallback: time_str_raw '{time_str_raw}' did not split into 2 parts.")
            
            # term_duration_from_row, start_date_from_row, end_date_from_row are now primarily set from detail page if meeting table found
            # If not, they retain values from main table lookahead's term_date_str_from_row
            if not term_date_str_from_row: # If it was never set by main table lookahead or detail page.
                 logger.warning(f"CRN {crn}: term_date_str_from_row is still empty. Duration/Start/End dates will be default.")
                 term_duration_from_row = "Unknown" # Default if no date info found
                 start_date_from_row, end_date_from_row = "", ""
            elif " to " not in term_date_str_from_row : #If it was set but is not a valid "X to Y" string
                 logger.warning(f"CRN {crn}: term_date_str_from_row ('{term_date_str_from_row}') is not a valid range. Duration/Start/End dates may be incorrect.")
                 # Attempt to derive duration still, but dates will be empty
                 term_duration_from_row = get_term_duration_str(term_date_str_from_row) if term_date_str_from_row else "Unknown"
                 start_date_from_row, end_date_from_row = "", ""
            else: # It was set by one of the methods and is a range
                term_duration_from_row = get_term_duration_str(term_date_str_from_row)
                start_date_from_row, end_date_from_row = get_formatted_term_dates(term_date_str_from_row)
            
            week_schedule_val = None
            if section_id_from_row and any(prefix in section_id_from_row.upper() for prefix in ['L', 'T', 'P']): 
                week_schedule_val = get_lab_week_schedule(section_id_from_row) 
            
            final_long_title = long_title_detail if long_title_detail and long_title_detail != title_from_row else title_from_row
            if not final_long_title or final_long_title == "Title N/A": 
                final_long_title = f"{base_course_code_from_row} Section {section_id_from_row}"

            # ADDED: Log state of meeting_dates_from_row_formatted before final dict creation
            logger.debug(f"CRN {crn}: State of meeting_dates_from_row_formatted BEFORE creating final dict: {meeting_dates_from_row_formatted}")

            specific_course_obj_dict = {
                "section_id": section_id_from_row,
                "crn": crn,
                "term": term_code_for_logging,
                "title": final_long_title, 
                "section_type": parsed_section_type_detail,
                "status": status_detail,
                "instructor": instructor_from_row,
                "meeting_dates": meeting_dates_from_row_formatted,
                "duration": term_duration_from_row,
                "start_date": start_date_from_row,
                "end_date": end_date_from_row,
                "also_register": also_register_list_from_row,
                "week_schedule": week_schedule_val,
                "course_description_full": course_description_detail,
                "section_information_detail": section_info_detail,
                "credit_value": credit_value_detail,
                "course_code": base_course_code_from_row,
                "course_long_title": final_long_title, 
                "prerequisites": prereqs_detail,
                "category_name": category_name
            }
            
            course_identifier_for_log = f"{specific_course_obj_dict.get('course_code', 'N/A')} {specific_course_obj_dict.get('section_id', 'N/A')} (CRN: {specific_course_obj_dict.get('crn', 'N/A')})"
            try:
                data_to_log_str = json.dumps(specific_course_obj_dict, indent=2, sort_keys=True, ensure_ascii=False)
                logger.debug(f"PARSING COURSE {course_identifier_for_log}: {data_to_log_str}")
            except TypeError as te: 
                logger.debug(f"PARSING COURSE {course_identifier_for_log}: {specific_course_obj_dict} (json.dumps failed: {te})")

            all_specific_courses_data_to_upload.append(specific_course_obj_dict)

        except Exception as e:
            logger.error(f"Error processing primary row {row_idx} or its subsequent detail rows for category '{category_name}', CRN '{crn if 'crn' in locals() and crn else 'N/A'}': {e}", exc_info=True)
            row_idx +=1 # Ensure progress even if an error occurs for a specific course block

    return all_specific_courses_data_to_upload
