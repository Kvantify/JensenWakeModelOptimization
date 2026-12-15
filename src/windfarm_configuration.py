import json
import numpy as np
from dataclasses import dataclass, field
from pathlib import Path


# --- 1. Constants Loading ---
# This section robustly finds and loads the CONSTANTS.json file from the project root.

def load_constants_from_root(file_path: Path) -> dict:
    """Loads and parses the constants JSON file from the project root."""
    if not file_path.exists():
        raise FileNotFoundError(
            f"CONSTANTS.json not found at the expected path: {file_path}. "
            "Ensure this script's location relative to the project root is correct."
        )
    with open(file_path, encoding='utf-8') as f:
        return json.load(f)

PROJECT_ROOT = Path(__file__).resolve().parent.parent
CONSTANTS_PATH = PROJECT_ROOT / "CONSTANTS.json"
# Load constants once at the module level for efficiency.
CONSTANTS = load_constants_from_root(CONSTANTS_PATH)
# Extract the specific constant needed for cleaner access in the class.
AXIAL_INDUCTION_FACTOR = CONSTANTS["jensenWakeModel"]["axialInductionFactor"]["value"]


@dataclass(frozen=True)
class WindFarmConfiguration:
    """
    An immutable dataclass to hold all physical and geometric parameters of a wind farm
    and to generate the corresponding deficit matrix based on the Jensen wake model.
    """
    # Grid Geometry
    rows: int
    cols: int
    row_spacing: float  # meters
    col_spacing: float  # meters

    # Wind & Turbine Parameters
    wind_direction: float  # degrees (0°=N, 90°=E)
    wind_speed: float      # m/s
    rotor_radius: float    # meters (r₀)
    wake_decay: float      # dimensionless wake decay constant (α)

    # Lazily computed properties are not part of the repr by default.
    # They are mutable internally despite the frozen=True status.
    _slot_positions: np.ndarray = field(init=False, repr=False)
    _deficit_matrix: np.ndarray = field(init=False, repr=False)

    def __post_init__(self):
        """
        Validates the configuration parameters after initialization and sets up
        placeholders for lazily-computed properties.
        """
        # --- 1. Input Validation ---
        if not isinstance(self.rows, int) or not isinstance(self.cols, int):
            raise TypeError("Grid 'rows' and 'cols' must be integers.")

        if self.rows <= 1 or self.cols <= 1:
            raise ValueError(f"Grid 'rows' ({self.rows}) and 'cols' ({self.cols}) must each be >= 2.")

        # Validate against UI control constraints
        min_rows = CONSTANTS["uiControls"]["gridConfiguration"]["rows"]["min"]
        max_rows = CONSTANTS["uiControls"]["gridConfiguration"]["rows"]["max"]
        min_cols = CONSTANTS["uiControls"]["gridConfiguration"]["cols"]["min"]
        max_cols = CONSTANTS["uiControls"]["gridConfiguration"]["cols"]["max"]

        if not (min_rows <= self.rows <= max_rows):
            raise ValueError(
                f"Grid 'rows' ({self.rows}) must be in the range [{min_rows}, {max_rows}]."
            )

        if not (min_cols <= self.cols <= max_cols):
            raise ValueError(
                f"Grid 'cols' ({self.cols}) must be in the range [{min_cols}, {max_cols}]."
            )

        # Validate spacing against UI control constraints
        min_row_spacing = CONSTANTS["uiControls"]["gridConfiguration"]["rowSpacing"]["min"]
        max_row_spacing = CONSTANTS["uiControls"]["gridConfiguration"]["rowSpacing"]["max"]
        min_col_spacing = CONSTANTS["uiControls"]["gridConfiguration"]["colSpacing"]["min"]
        max_col_spacing = CONSTANTS["uiControls"]["gridConfiguration"]["colSpacing"]["max"]

        if not (min_row_spacing <= self.row_spacing <= max_row_spacing):
            raise ValueError(
                f"Grid 'row_spacing' ({self.row_spacing}) must be in the range "
                f"[{min_row_spacing}, {max_row_spacing}] meters."
            )

        if not (min_col_spacing <= self.col_spacing <= max_col_spacing):
            raise ValueError(
                f"Grid 'col_spacing' ({self.col_spacing}) must be in the range "
                f"[{min_col_spacing}, {max_col_spacing}] meters."
            )

        if not (0 <= self.wind_direction <= 360):
            raise ValueError(f"Parameter 'wind_direction' ({self.wind_direction}) must be in the range [0, 360].")

        # Validate wind speed against UI control constraints
        min_wind_speed = CONSTANTS["uiControls"]["windParameters"]["windSpeed"]["min"]
        max_wind_speed = CONSTANTS["uiControls"]["windParameters"]["windSpeed"]["max"]
        if not (min_wind_speed <= self.wind_speed <= max_wind_speed):
            raise ValueError(
                f"Parameter 'wind_speed' ({self.wind_speed}) must be in the range "
                f"[{min_wind_speed}, {max_wind_speed}] m/s."
            )

        # Validate rotor radius against UI control constraints
        min_rotor = CONSTANTS["uiControls"]["windParameters"]["rotorRadius"]["min"]
        max_rotor = CONSTANTS["uiControls"]["windParameters"]["rotorRadius"]["max"]
        if not (min_rotor <= self.rotor_radius <= max_rotor):
            raise ValueError(
                f"Parameter 'rotor_radius' ({self.rotor_radius}) must be in the range "
                f"[{min_rotor}, {max_rotor}] meters."
            )

        # Validate wake decay against UI control constraints
        min_decay = CONSTANTS["uiControls"]["windParameters"]["wakeDecay"]["min"]
        max_decay = CONSTANTS["uiControls"]["windParameters"]["wakeDecay"]["max"]
        if not (min_decay <= self.wake_decay <= max_decay):
            raise ValueError(
                f"Parameter 'wake_decay' ({self.wake_decay}) must be in the range "
                f"[{min_decay}, {max_decay}]."
            )
        # We use object.__setattr__ to initialize the lazy-loaded fields
        # on this frozen instance without raising a FrozenInstanceError.
        object.__setattr__(self, '_slot_positions', None)
        object.__setattr__(self, '_deficit_matrix', None)

    def __repr__(self) -> str:
        """
        Provides an unambiguous, machine-readable representation of the object,
        ideally allowing for its recreation.
        """
        return (
            f"{self.__class__.__name__}("
            f"rows={self.rows}, cols={self.cols}, "
            f"row_spacing={self.row_spacing}, col_spacing={self.col_spacing}, "
            f"wind_direction={self.wind_direction}, wind_speed={self.wind_speed}, "
            f"rotor_radius={self.rotor_radius}, wake_decay={self.wake_decay})"
        )

    def __str__(self) -> str:
        """
        Provides a clean, human-readable summary of the wind farm configuration.
        """
        dir_str = self._get_wind_direction_str()
        header = "Wind Farm Configuration"
        separator = "-" * len(header)
        return (
            f"{header}\n{separator}\n"
            f"Grid Geometry:\n"
            f"  - Layout:       {self.rows} rows x {self.cols} cols ({self.num_slots} total slots)\n"
            f"  - Spacing:      {self.row_spacing}m (rows) x {self.col_spacing}m (cols)\n"
            f"Wind & Turbine Parameters:\n"
            f"  - Wind From:    {self.wind_direction}° ({dir_str})\n"
            f"  - Wind Speed:   {self.wind_speed} m/s\n"
            f"  - Rotor Radius: {self.rotor_radius} m\n"
            f"  - Wake Decay (α): {self.wake_decay}"
        )

    def _get_wind_direction_str(self) -> str:
        """Helper to convert wind angle to a cardinal direction string."""
        directions = {
            "North": (337.5, 22.5), "Northeast": (22.5, 67.5),
            "East": (67.5, 112.5), "Southeast": (112.5, 157.5),
            "South": (157.5, 202.5), "Southwest": (202.5, 247.5),
            "West": (247.5, 292.5), "Northwest": (292.5, 337.5)
        }
        for name, (start, end) in directions.items():
            if start > end:  # Handles the North wrap-around case
                if self.wind_direction >= start or self.wind_direction < end:
                    return name
            elif start <= self.wind_direction < end:
                return name
        return "Unknown"

    @property
    def num_slots(self) -> int:
        return self.rows * self.cols

    @property
    def slot_positions(self) -> np.ndarray:
        if self._slot_positions is None:
            positions = np.array([
                [c * self.col_spacing, r * self.row_spacing]
                for r in range(self.rows) for c in range(self.cols)
            ], dtype=float)
            # Use object.__setattr__ to cache the value on the frozen instance
            object.__setattr__(self, '_slot_positions', positions)
        return self._slot_positions

    @property
    def deficit_matrix(self) -> np.ndarray:
        if self._deficit_matrix is None:
            # Use object.__setattr__ to cache the value on the frozen instance
            object.__setattr__(self, '_deficit_matrix', self._generate_deficit_matrix())
        return self._deficit_matrix

    def _wind_direction_to_vector(self) -> np.ndarray:
        """
        Convert wind direction (in degrees) to a velocity vector.
        Uses meteorological convention:
        - 0° = FROM North = TO South = moving down (+Y)
        - 90° = FROM East = TO West = moving left (-X)
        - 180° = FROM South = TO North = moving up (-Y)
        - 270° = FROM West = TO East = moving right (+X)

        This matches the TypeScript implementation in windUtils.ts
        """
        wind_dir_rad = np.deg2rad(self.wind_direction)
        return np.array([-np.sin(wind_dir_rad), np.cos(wind_dir_rad)])

    def _generate_deficit_matrix(self) -> np.ndarray:
        """
        Calculate wake deficit matrix using Jensen wake model with cone geometry.

        This implementation exactly matches the TypeScript version in optimizationUtils.ts:
        1. Wind direction: only downstream turbines are affected
        2. Wake cone geometry: only turbines within the expanding wake cone are affected
        3. Jensen wake model: deficit decreases with distance

        Returns NxN deficit matrix where element [i][j] is the deficit at slot j
        caused by a turbine at slot i.
        """
        slots = self.slot_positions
        wind_vector = self._wind_direction_to_vector()

        # displacement[i, j] = slots[j] - slots[i]
        displacement = slots[np.newaxis, :, :] - slots[:, np.newaxis, :]

        # Downstream distance along the wind direction (dot product)
        downstream_distance = displacement @ wind_vector

        # Perpendicular distance from the wake centerline (|2D cross product|)
        perpendicular_distance = np.abs(
            displacement[..., 0] * wind_vector[1] - displacement[..., 1] * wind_vector[0]
        )

        # Wake radius r(x) = r₀ + α·x; j is affected if it is downstream of i and inside the cone
        wake_radius = self.rotor_radius + self.wake_decay * downstream_distance
        in_wake = (downstream_distance > 0) & (perpendicular_distance <= wake_radius)

        # Jensen deficit: d = 2a * (r₀ / (r₀ + α·x))²
        with np.errstate(divide="ignore", invalid="ignore"):
            ratio = self.rotor_radius / wake_radius
        d_matrix = np.where(in_wake, 2 * AXIAL_INDUCTION_FACTOR * ratio**2, 0.0)
        np.fill_diagonal(d_matrix, 0.0)

        return d_matrix

    def print_d_matrix(self, precision: int = 3) -> None:
        """
        Print the deficit matrix in a beautiful, readable format.

        Parameters:
        -----------
        precision : int
            Number of decimal places to display (default: 3)
        """
        D = self.deficit_matrix
        N = D.shape[0]

        # Header
        print("\n" + "=" * 80)
        print("DEFICIT MATRIX (D)")
        print("=" * 80)
        print(f"Dimensions: {N} × {N} (slots)")
        print(f"D[i,j] = wake deficit at slot j caused by a turbine at slot i")
        print("=" * 80)

        # Determine column width based on precision
        col_width = precision + 4  # e.g., "0.123 " needs 6 characters

        # Print column headers
        header_line = "     "  # Space for row labels
        for j in range(N):
            header_line += f"{j:>{col_width}}"
        print(header_line)
        print("     " + "-" * (col_width * N))

        # Print each row
        for i in range(N):
            row_str = f"{i:3d} |"
            for j in range(N):
                value = D[i, j]
                if value == 0:
                    # Use dots for zero values to improve readability
                    row_str += f"{'·':>{col_width}}"
                else:
                    # Format non-zero values with specified precision
                    row_str += f"{value:>{col_width}.{precision}f}"
            print(row_str)

        print("=" * 80 + "\n")

    def visualize_solution(self, y_vector: np.ndarray, figsize: tuple[int, int] = (12, 10)) -> None:
        """
        Visualize the wind farm layout with turbines and wake cones using matplotlib.

        Parameters:
        -----------
        y_vector : np.ndarray
            Binary vector indicating turbine placement (1 = turbine placed, 0 = empty)
            Length must equal num_slots (rows * cols)
        figsize : tuple[int, int]
            Figure size in inches (width, height)
        """
        import matplotlib.pyplot as plt
        from matplotlib.patches import Polygon
        import matplotlib.patches as mpatches

        if len(y_vector) != self.num_slots:
            raise ValueError(
                f"y_vector length ({len(y_vector)}) must equal num_slots ({self.num_slots})"
            )

        # Create figure and axis
        fig, ax = plt.subplots(figsize=figsize)
        ax.set_aspect('equal')
        ax.set_facecolor('#0a1628')
        fig.patch.set_facecolor('#0a1628')

        # Get slot positions
        positions = self.slot_positions

        # Calculate wind direction vector (meteorological convention)
        wind_dir_rad = np.deg2rad(self.wind_direction)
        wind_vector = np.array([-np.sin(wind_dir_rad), np.cos(wind_dir_rad)])

        # Grid dimensions
        grid_width = (self.cols - 1) * self.col_spacing
        grid_height = (self.rows - 1) * self.row_spacing

        # Calculate conservative wake length (use grid diagonal * 2 for safety)
        wake_length = np.sqrt(grid_width**2 + grid_height**2) * 2
        r0 = self.rotor_radius * 0.5  # Scale for visualization (matches WAKE_VISUALIZATION_SCALE)
        alpha = self.wake_decay

        # Calculate perpendicular vector for wake cone width
        perp_vector = np.array([-wind_vector[1], wind_vector[0]])

        # Find bounding box of all wake cones
        min_x, max_x = 0, grid_width
        min_y, max_y = 0, grid_height

        for i, (x, y) in enumerate(positions):
            if y_vector[i] == 0:
                continue

            # Wake cone vertices
            start_left = np.array([x, y]) + perp_vector * r0
            start_right = np.array([x, y]) - perp_vector * r0

            end_radius = r0 + alpha * wake_length
            end_center = np.array([x, y]) + wind_vector * wake_length
            end_left = end_center + perp_vector * end_radius
            end_right = end_center - perp_vector * end_radius

            # Update bounds
            all_x = [start_left[0], start_right[0], end_left[0], end_right[0]]
            all_y = [start_left[1], start_right[1], end_left[1], end_right[1]]
            min_x = min(min_x, *all_x)
            max_x = max(max_x, *all_x)
            min_y = min(min_y, *all_y)
            max_y = max(max_y, *all_y)

        # Add safety margin (15% of the total extent)
        x_extent = max_x - min_x
        y_extent = max_y - min_y
        padding_x = x_extent * 0.15
        padding_y = y_extent * 0.15

        # Calculate total extents including padding
        total_x_extent = (max_x + padding_x) - (min_x - padding_x)
        total_y_extent = (max_y + padding_y) - (min_y - padding_y)

        # Use the larger extent for both dimensions to make it square
        max_extent = max(total_x_extent, total_y_extent)

        # Calculate centers
        center_x = (min_x + max_x) / 2
        center_y = (min_y + max_y) / 2

        # Set square limits centered on the data
        half_extent = max_extent / 2
        ax.set_xlim(center_x - half_extent, center_x + half_extent)
        ax.set_ylim(center_y - half_extent, center_y + half_extent)

        # Draw wake cones first (behind everything)
        for i, (x, y) in enumerate(positions):
            if y_vector[i] == 0:
                continue

            # Calculate wake cone vertices
            start_left = np.array([x, y]) + perp_vector * r0
            start_right = np.array([x, y]) - perp_vector * r0

            end_radius = r0 + alpha * wake_length
            end_center = np.array([x, y]) + wind_vector * wake_length
            end_left = end_center + perp_vector * end_radius
            end_right = end_center - perp_vector * end_radius

            # Draw wake cone as polygon
            wake_vertices = np.array([start_left, end_left, end_right, start_right])
            wake_polygon = Polygon(wake_vertices,
                                facecolor='#3baee3',
                                alpha=0.15,
                                edgecolor='none')
            ax.add_patch(wake_polygon)

        # Draw grid lines
        for row in range(self.rows):
            y_pos = row * self.row_spacing
            ax.plot([0, grid_width], [y_pos, y_pos],
                color='#394d5c', alpha=0.3, linewidth=0.5, zorder=1)

        for col in range(self.cols):
            x_pos = col * self.col_spacing
            ax.plot([x_pos, x_pos], [0, grid_height],
                color='#394d5c', alpha=0.3, linewidth=0.5, zorder=1)

        # Calculate power for each turbine (for color coding)
        D = self.deficit_matrix
        turbine_powers = []

        for j in range(self.num_slots):
            if y_vector[j] == 0:
                turbine_powers.append(0.0)
                continue

            # Calculate deficit for turbine j
            deficit_squared_sum = 0.0
            for i in range(self.num_slots):
                if i != j and y_vector[i] == 1:
                    deficit_squared_sum += D[i, j] ** 2

            combined_deficit = np.sqrt(min(deficit_squared_sum, 1.0))
            power = (1 - combined_deficit) ** 3
            turbine_powers.append(power)

        # Draw empty slots
        for i, (x, y) in enumerate(positions):
            if y_vector[i] == 0:
                circle = plt.Circle((x, y), 6, color='#5c6b7a', alpha=0.5, zorder=2)
                ax.add_patch(circle)
                circle_edge = plt.Circle((x, y), 6, fill=False,
                                        edgecolor='#6b7f8c', linewidth=1, zorder=2)
                ax.add_patch(circle_edge)

        # Draw placed turbines with color based on power
        for i, (x, y) in enumerate(positions):
            if y_vector[i] == 1:
                power = turbine_powers[i]

                # Color interpolation from green (100%) to red (0%)
                if power > 0.5:
                    # Green to yellow
                    hue = 142 - (142 - 60) * (1 - power) / 0.5
                else:
                    # Yellow to red
                    hue = 60 * (power / 0.5)

                # Convert HSL to RGB (approximate)
                from colorsys import hls_to_rgb
                rgb = hls_to_rgb(hue/360, 0.46, 0.76)

                # Draw glow
                glow = plt.Circle((x, y), 25, color=rgb, alpha=0.2, zorder=3)
                ax.add_patch(glow)

                # Draw turbine
                turbine = plt.Circle((x, y), 12, color=rgb, alpha=0.9, zorder=4)
                ax.add_patch(turbine)

                # Draw edge
                edge = plt.Circle((x, y), 12, fill=False,
                                edgecolor=rgb, linewidth=2, zorder=4)
                ax.add_patch(edge)

                # Draw highlight
                highlight = plt.Circle((x - 3, y - 3), 4, color='white', alpha=0.3, zorder=5)
                ax.add_patch(highlight)

        # Add wind direction arrow (positioned above the grid)
        # Get the final axes limits for robust positioning
        x_lim = ax.get_xlim()
        y_lim = ax.get_ylim()

        # Calculate the horizontal center of the plot
        x_center = (x_lim[0] + x_lim[1]) / 2

        # Calculate vertical positions relative to the top of the plot
        y_range = y_lim[1] - y_lim[0]
        # Position the top text 5% down from the top edge
        top_text_y = y_lim[1] - (y_range * 0.01)
        # Define a consistent vertical spacing
        vertical_spacing = y_range * 0.02

        # Add the 'Wind speed' text
        ax.text(x_center, top_text_y,
            f'Wind speed: {self.wind_speed} m/s',
            ha='center', va='top', color='#c9d1d9', fontsize=12, weight='bold')

        # Add the 'Wind direction' text below the first text
        direction_text_y = top_text_y - vertical_spacing
        ax.text(x_center, direction_text_y,
            f'Wind direction: {self.wind_direction}° ({self._get_wind_direction_str()})',
            ha='center', va='top', color='#c9d1d9', fontsize=12, weight='bold')





        # Add labels
        ax.set_xlabel('Distance (m)', color='#8b949e', fontsize=11)
        ax.set_ylabel('Distance (m)', color='#8b949e', fontsize=11)

        # Style ticks
        ax.tick_params(colors='#8b949e', labelsize=9)
        for spine in ax.spines.values():
            spine.set_edgecolor('#394d5c')
            spine.set_linewidth(0.5)

        # Add legend OUTSIDE plot area (horizontally on top, next to title)
        legend_elements = [
            mpatches.Patch(facecolor='#4ca055', label='High Power (>90%)'),
            mpatches.Patch(facecolor='#d4a942', label='Medium Power (70-90%)'),
            mpatches.Patch(facecolor='#d47942', label='Reduced Power (<70%)'),
            mpatches.Patch(facecolor='#3baee3', alpha=0.15, label='Wake Cone'),
        ]
        ax.legend(handles=legend_elements,
                bbox_to_anchor=(1.0, 1.001),
                loc='lower right',
                ncol=4,
                framealpha=0.9,
                facecolor='#161b22',
                edgecolor='#394d5c',
                labelcolor='#c9d1d9',
                fontsize=9)

        plt.tight_layout()
        plt.show()
